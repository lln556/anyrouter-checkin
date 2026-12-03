import assert from "node:assert/strict";
import test from "node:test";

import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import {
  computeNextRetryWithinDay,
  createDailyRetryCoordinator,
} from "../src/lib/checkin-daily-retry";
import {
  DEFAULT_DAILY_RETRY_POLICY,
  type DailyRetryPolicy,
} from "../src/lib/checkin-schedule";
import {
  hasFailedCheckinTodayForAccounts,
  listUnsucceededActiveAccountsToday,
  type CheckinServiceResult,
} from "../src/lib/checkin-service";
import * as schema from "../src/lib/db/schema";

const silentLogger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

type ScheduledTimer = {
  id: number;
  delayMs: number;
  callback: () => void;
  cleared: boolean;
  fired: boolean;
};

function createFakeTimers() {
  let nextId = 1;
  const timers: ScheduledTimer[] = [];

  return {
    timers,
    setTimer(callback: () => void, delayMs: number) {
      const entry: ScheduledTimer = {
        id: nextId++,
        delayMs,
        callback,
        cleared: false,
        fired: false,
      };
      timers.push(entry);
      return entry.id;
    },
    clearTimer(id: number) {
      const entry = timers.find((timer) => timer.id === id);
      if (entry) entry.cleared = true;
    },
    activeTimers() {
      return timers.filter((timer) => !timer.cleared && !timer.fired);
    },
    latestActive() {
      const active = timers.filter((timer) => !timer.cleared && !timer.fired);
      return active.at(-1) ?? null;
    },
    async fireLatest() {
      const active = timers.filter((timer) => !timer.cleared && !timer.fired);
      const timer = active.at(-1);
      assert.ok(timer, "expected an active timer to fire");
      timer.fired = true;
      timer.callback();
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

function makeResult(accountId: number, success: boolean): CheckinServiceResult {
  return {
    accountId,
    username: `acc-${accountId}`,
    success,
    message: success ? "ok" : "failed",
    balance: 10,
    usedQuota: 1,
    income: success ? 5 : null,
  };
}

function createSqliteFixture() {
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.exec(`
    CREATE TABLE accounts (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL,
      anyrouter_username TEXT NOT NULL,
      session_cookie TEXT NOT NULL,
      api_user TEXT NOT NULL,
      session_refreshed_at TEXT,
      balance REAL,
      used_quota REAL,
      last_checkin_at TEXT,
      last_checkin_status TEXT,
      is_active INTEGER NOT NULL,
      extra_data TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE checkin_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      success INTEGER NOT NULL,
      message TEXT,
      balance REAL,
      used_quota REAL,
      income REAL,
      operation_id TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 1,
      proxy_node TEXT,
      proxy_ip TEXT,
      created_at TEXT NOT NULL
    );
  `);
  return { sqlite, database: drizzle(sqlite, { schema }) };
}

test("computeNextRetryWithinDay spans 30..120m, clamps near Shanghai midnight, and stops when < minMinutes remain", () => {
  const morning = new Date("2026-07-15T08:00:00+08:00");
  const atZero = computeNextRetryWithinDay(morning, DEFAULT_DAILY_RETRY_POLICY, () => 0);
  const atHigh = computeNextRetryWithinDay(morning, DEFAULT_DAILY_RETRY_POLICY, () => 0.9999);
  const atOverflow = computeNextRetryWithinDay(morning, DEFAULT_DAILY_RETRY_POLICY, () => 1);
  const atNaN = computeNextRetryWithinDay(morning, DEFAULT_DAILY_RETRY_POLICY, () => Number.NaN);

  assert.equal(atZero?.day, "2026-07-15");
  assert.equal(atZero?.delayMinutes, 30);
  assert.equal(atZero?.delayMs, 30 * 60_000);
  assert.equal(atZero?.nextRetryAt.toISOString(), new Date("2026-07-15T08:30:00+08:00").toISOString());

  assert.equal(atHigh?.delayMinutes, 120);
  assert.equal(atHigh?.nextRetryAt.toISOString(), new Date("2026-07-15T10:00:00+08:00").toISOString());
  assert.equal(atOverflow?.delayMinutes, 120);
  assert.equal(atNaN?.delayMinutes, 30);

  const lateEvening = new Date("2026-07-15T23:10:00+08:00");
  const clamped = computeNextRetryWithinDay(lateEvening, DEFAULT_DAILY_RETRY_POLICY, () => 0.9999);
  assert.equal(clamped?.day, "2026-07-15");
  assert.equal(clamped?.delayMinutes, 49);
  assert.equal(clamped?.nextRetryAt.toISOString(), new Date("2026-07-15T23:59:00+08:00").toISOString());

  const tooLate = new Date("2026-07-15T23:30:00+08:00");
  assert.equal(computeNextRetryWithinDay(tooLate, DEFAULT_DAILY_RETRY_POLICY, () => 0), null);
});

test("scheduled partial failure retries only unsucceeded accounts after 30..120m and stops once all succeed", async () => {
  let now = new Date("2026-07-15T00:05:00+08:00");
  let pending = [1, 2];
  const retriedBatches: number[][] = [];
  const notifications: CheckinServiceResult[][] = [];
  const fakeTimers = createFakeTimers();

  const coordinator = createDailyRetryCoordinator({
    getPolicy: () => DEFAULT_DAILY_RETRY_POLICY,
    hasPrimaryWindowPassedToday: () => true,
    listPendingAccountIdsToday: () => [...pending],
    hasFailedCheckinToday: () => true,
    checkinAll: async () => {
      pending = [2];
      return [makeResult(1, true), makeResult(2, false)];
    },
    checkinAccountIds: async (accountIds) => {
      retriedBatches.push(accountIds);
      pending = [];
      return accountIds.map((id) => makeResult(id, true));
    },
    notify: async (results) => {
      notifications.push(results);
    },
    clock: () => now,
    random: () => 0.5,
    timers: { set: fakeTimers.setTimer, clear: fakeTimers.clearTimer },
    logger: silentLogger,
  });

  const initial = await coordinator.runScheduled();
  assert.equal(initial.skipped, false);
  assert.equal(initial.results.length, 2);

  const scheduled = coordinator.getSnapshot();
  assert.equal(scheduled.status, "scheduled");
  assert.equal(scheduled.day, "2026-07-15");
  assert.equal(scheduled.pendingAccountCount, 1);
  assert.ok(scheduled.delayMinutes !== null && scheduled.delayMinutes >= 30 && scheduled.delayMinutes <= 120);
  assert.equal(fakeTimers.activeTimers().length, 1);

  now = new Date(scheduled.nextRetryAt!);
  await fakeTimers.fireLatest();

  assert.deepEqual(retriedBatches, [[2]]);
  assert.equal(notifications.length, 2);
  assert.deepEqual(notifications[1], [makeResult(2, true)]);
  assert.equal(coordinator.getSnapshot().status, "idle");
  assert.equal(fakeTimers.activeTimers().length, 0);
});

test("repeated failures loop with fresh random 30..120m delays until all accounts succeed", async () => {
  let now = new Date("2026-07-15T00:05:00+08:00");
  let pending = [10];
  let retryAttempts = 0;
  const randomValues = [0, 0.9999, 0.25];
  let randomIndex = 0;
  const scheduledDelays: number[] = [];
  const fakeTimers = createFakeTimers();

  const coordinator = createDailyRetryCoordinator({
    getPolicy: () => DEFAULT_DAILY_RETRY_POLICY,
    hasPrimaryWindowPassedToday: () => true,
    listPendingAccountIdsToday: () => [...pending],
    hasFailedCheckinToday: () => true,
    checkinAll: async () => [makeResult(10, false)],
    checkinAccountIds: async () => {
      retryAttempts += 1;
      if (retryAttempts === 2) {
        pending = [];
        return [makeResult(10, true)];
      }
      return [makeResult(10, false)];
    },
    notify: async () => undefined,
    clock: () => now,
    random: () => randomValues[randomIndex++] ?? 0.5,
    timers: {
      set: (cb, ms) => {
        scheduledDelays.push(ms / 60_000);
        return fakeTimers.setTimer(cb, ms);
      },
      clear: fakeTimers.clearTimer,
    },
    logger: silentLogger,
  });

  await coordinator.runScheduled();
  assert.equal(scheduledDelays[0], 30);

  now = new Date(coordinator.getSnapshot().nextRetryAt!);
  await fakeTimers.fireLatest();
  assert.equal(retryAttempts, 1);
  assert.equal(scheduledDelays[1], 120);
  assert.equal(coordinator.getSnapshot().status, "scheduled");

  now = new Date(coordinator.getSnapshot().nextRetryAt!);
  await fakeTimers.fireLatest();
  assert.equal(retryAttempts, 2);
  assert.equal(coordinator.getSnapshot().status, "idle");
  assert.equal(fakeTimers.activeTimers().length, 0);
});

test("when accounts succeed manually before timer fires, retry runs zero check-ins and sends zero notifications", async () => {
  let now = new Date("2026-07-15T00:05:00+08:00");
  let pending = [3];
  let retryCalls = 0;
  let notifyCalls = 0;
  const fakeTimers = createFakeTimers();

  const coordinator = createDailyRetryCoordinator({
    getPolicy: () => DEFAULT_DAILY_RETRY_POLICY,
    hasPrimaryWindowPassedToday: () => true,
    listPendingAccountIdsToday: () => [...pending],
    hasFailedCheckinToday: () => true,
    checkinAll: async () => [makeResult(3, false)],
    checkinAccountIds: async () => {
      retryCalls += 1;
      return [];
    },
    notify: async () => {
      notifyCalls += 1;
    },
    clock: () => now,
    random: () => 0,
    timers: { set: fakeTimers.setTimer, clear: fakeTimers.clearTimer },
    logger: silentLogger,
  });

  await coordinator.runScheduled();
  assert.equal(notifyCalls, 1);
  assert.equal(coordinator.getSnapshot().status, "scheduled");

  pending = [];
  now = new Date(coordinator.getSnapshot().nextRetryAt!);
  await fakeTimers.fireLatest();

  assert.equal(retryCalls, 0);
  assert.equal(notifyCalls, 1);
  assert.equal(coordinator.getSnapshot().status, "idle");
});

test("stale retry timer firing after Shanghai midnight rollover is discarded safely", async () => {
  let now = new Date("2026-07-15T22:30:00+08:00");
  let retryCalls = 0;
  let notifyCalls = 0;
  const fakeTimers = createFakeTimers();

  const coordinator = createDailyRetryCoordinator({
    getPolicy: () => DEFAULT_DAILY_RETRY_POLICY,
    hasPrimaryWindowPassedToday: () => true,
    listPendingAccountIdsToday: () => [4],
    hasFailedCheckinToday: () => true,
    checkinAll: async () => [makeResult(4, false)],
    checkinAccountIds: async () => {
      retryCalls += 1;
      return [makeResult(4, true)];
    },
    notify: async () => {
      notifyCalls += 1;
    },
    clock: () => now,
    random: () => 0,
    timers: { set: fakeTimers.setTimer, clear: fakeTimers.clearTimer },
    logger: silentLogger,
  });

  await coordinator.runScheduled();
  assert.equal(coordinator.getSnapshot().day, "2026-07-15");

  now = new Date("2026-07-16T00:01:00+08:00");
  await fakeTimers.fireLatest();

  assert.equal(retryCalls, 0);
  assert.equal(notifyCalls, 1);
  assert.equal(coordinator.getSnapshot().status, "idle");
  assert.equal(fakeTimers.activeTimers().length, 0);
});

test("overlap guard cancels armed retry on scheduled run and skips duplicate triggers while running", async () => {
  const now = new Date("2026-07-15T06:00:00+08:00");
  let pending = [5];
  let releaseSecondScheduled!: () => void;
  let scheduledCalls = 0;
  const fakeTimers = createFakeTimers();

  const coordinator = createDailyRetryCoordinator({
    getPolicy: () => DEFAULT_DAILY_RETRY_POLICY,
    hasPrimaryWindowPassedToday: () => true,
    listPendingAccountIdsToday: () => [...pending],
    hasFailedCheckinToday: () => true,
    checkinAll: async () => {
      scheduledCalls += 1;
      if (scheduledCalls === 1) {
        return [makeResult(5, false)];
      }
      await new Promise<void>((resolve) => {
        releaseSecondScheduled = resolve;
      });
      pending = [];
      return [makeResult(5, true)];
    },
    checkinAccountIds: async () => [makeResult(5, true)],
    notify: async () => undefined,
    clock: () => now,
    random: () => 0,
    timers: { set: fakeTimers.setTimer, clear: fakeTimers.clearTimer },
    logger: silentLogger,
  });

  await coordinator.runScheduled();
  const firstTimer = fakeTimers.latestActive();
  assert.ok(firstTimer);

  const inFlight = coordinator.runScheduled();
  assert.equal(firstTimer.cleared, true);
  assert.equal(coordinator.getSnapshot().status, "running");

  assert.deepEqual(await coordinator.runScheduled(), { skipped: true, results: [] });
  assert.deepEqual(await coordinator.runRetry("2026-07-15"), { skipped: true, results: [] });
  assert.equal((await coordinator.reconcile("manual")).status, "running");

  releaseSecondScheduled();
  const completed = await inFlight;
  assert.equal(completed.skipped, false);
  assert.equal(coordinator.getSnapshot().status, "idle");
});

test("startup and reload reconciliation respect primary window, failure state, and updated policy", async () => {
  let now = new Date("2026-07-15T00:01:00+08:00");
  let policy: DailyRetryPolicy = { enabled: true, minMinutes: 30, maxMinutes: 120 };
  let primaryPassed = false;
  let failedToday = false;
  const fakeTimers = createFakeTimers();

  const coordinator = createDailyRetryCoordinator({
    getPolicy: () => policy,
    hasPrimaryWindowPassedToday: () => primaryPassed,
    listPendingAccountIdsToday: () => [8],
    hasFailedCheckinToday: () => failedToday,
    checkinAll: async () => [],
    checkinAccountIds: async () => [],
    notify: async () => undefined,
    clock: () => now,
    random: () => 0,
    timers: { set: fakeTimers.setTimer, clear: fakeTimers.clearTimer },
    logger: silentLogger,
  });

  assert.equal((await coordinator.reconcile("startup")).status, "idle");
  assert.equal(fakeTimers.activeTimers().length, 0);

  failedToday = true;
  const afterFailure = await coordinator.reconcile("startup");
  assert.equal(afterFailure.status, "scheduled");
  assert.equal(afterFailure.delayMinutes, 30);
  const firstNextRetryAt = afterFailure.nextRetryAt;

  const repeatedStartup = await coordinator.reconcile("startup");
  assert.equal(repeatedStartup.nextRetryAt, firstNextRetryAt);
  assert.equal(fakeTimers.activeTimers().length, 1);

  policy = { enabled: false, minMinutes: 30, maxMinutes: 120 };
  assert.equal((await coordinator.reconcile("reload")).status, "idle");
  assert.equal(fakeTimers.activeTimers().length, 0);

  failedToday = false;
  primaryPassed = true;
  now = new Date("2026-07-15T00:10:00+08:00");
  policy = { enabled: true, minMinutes: 15, maxMinutes: 25 };
  const afterReload = await coordinator.reconcile("reload");
  assert.equal(afterReload.status, "scheduled");
  assert.equal(afterReload.delayMinutes, 15);
  assert.equal(afterReload.nextRetryAt, new Date("2026-07-15T00:25:00+08:00").toISOString());
});

test("manual reconciliation arms from idle, preserves existing nextRetryAt, and cancels once all succeed", async () => {
  let now = new Date("2026-07-15T09:00:00+08:00");
  let pending = [11, 12];
  const fakeTimers = createFakeTimers();

  const coordinator = createDailyRetryCoordinator({
    getPolicy: () => DEFAULT_DAILY_RETRY_POLICY,
    hasPrimaryWindowPassedToday: () => false,
    listPendingAccountIdsToday: () => [...pending],
    hasFailedCheckinToday: () => false,
    checkinAll: async () => [],
    checkinAccountIds: async () => [],
    notify: async () => undefined,
    clock: () => now,
    random: () => 0.5,
    timers: { set: fakeTimers.setTimer, clear: fakeTimers.clearTimer },
    logger: silentLogger,
  });

  const armed = await coordinator.reconcile("manual");
  assert.equal(armed.status, "scheduled");
  assert.equal(armed.pendingAccountCount, 2);
  const originalNextRetryAt = armed.nextRetryAt;
  const armedTimer = fakeTimers.latestActive();
  assert.ok(armedTimer);

  now = new Date("2026-07-15T09:10:00+08:00");
  pending = [12];
  const refreshed = await coordinator.reconcile("manual");
  assert.equal(refreshed.status, "scheduled");
  assert.equal(refreshed.nextRetryAt, originalNextRetryAt);
  assert.equal(refreshed.pendingAccountCount, 1);
  assert.equal(armedTimer.cleared, false);

  pending = [];
  const cleared = await coordinator.reconcile("manual");
  assert.equal(cleared.status, "idle");
  assert.equal(armedTimer.cleared, true);
});

test("transient pre-check errors during timer retry log and re-arm instead of dropping the retry loop", async () => {
  let now = new Date("2026-07-15T01:00:00+08:00");
  let pending = [21];
  let failNextLookup = false;
  let retryCalls = 0;
  const errors: unknown[][] = [];
  const fakeTimers = createFakeTimers();

  const coordinator = createDailyRetryCoordinator({
    getPolicy: () => DEFAULT_DAILY_RETRY_POLICY,
    hasPrimaryWindowPassedToday: () => true,
    listPendingAccountIdsToday: () => {
      if (failNextLookup) {
        failNextLookup = false;
        throw new Error("SQLITE_BUSY");
      }
      return [...pending];
    },
    hasFailedCheckinToday: () => true,
    checkinAll: async () => [makeResult(21, false)],
    checkinAccountIds: async (ids) => {
      retryCalls += 1;
      pending = [];
      return ids.map((id) => makeResult(id, true));
    },
    notify: async () => undefined,
    clock: () => now,
    random: () => 0,
    timers: { set: fakeTimers.setTimer, clear: fakeTimers.clearTimer },
    logger: {
      log: () => undefined,
      warn: () => undefined,
      error: (...args) => errors.push(args),
    },
  });

  await coordinator.runScheduled();
  assert.equal(coordinator.getSnapshot().status, "scheduled");

  failNextLookup = true;
  now = new Date(coordinator.getSnapshot().nextRetryAt!);
  await fakeTimers.fireLatest();

  assert.equal(retryCalls, 0);
  assert.equal(errors.length, 1);
  assert.equal(coordinator.getSnapshot().status, "scheduled");
  assert.equal(coordinator.getSnapshot().pendingAccountCount, 1);
  assert.equal(fakeTimers.activeTimers().length, 1);

  now = new Date(coordinator.getSnapshot().nextRetryAt!);
  await fakeTimers.fireLatest();

  assert.equal(retryCalls, 1);
  assert.equal(coordinator.getSnapshot().status, "idle");
});

test("concurrent runRetry calls execute only one check-in batch", async () => {
  const now = new Date("2026-07-15T02:00:00+08:00");
  let releasePolicy!: () => void;
  let policyCalls = 0;
  let checkinCalls = 0;

  const coordinator = createDailyRetryCoordinator({
    getPolicy: async () => {
      policyCalls += 1;
      if (policyCalls === 1) {
        await new Promise<void>((resolve) => {
          releasePolicy = resolve;
        });
      }
      return { enabled: true, minMinutes: 30, maxMinutes: 120 };
    },
    hasPrimaryWindowPassedToday: () => true,
    listPendingAccountIdsToday: () => (checkinCalls > 0 ? [] : [31]),
    hasFailedCheckinToday: () => true,
    checkinAll: async () => [],
    checkinAccountIds: async (ids) => {
      checkinCalls += 1;
      return ids.map((id) => makeResult(id, true));
    },
    notify: async () => undefined,
    clock: () => now,
    random: () => 0,
    logger: silentLogger,
  });

  const first = coordinator.runRetry("2026-07-15");
  const second = coordinator.runRetry("2026-07-15");
  releasePolicy();

  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(checkinCalls, 1);
  assert.deepEqual(
    [firstResult.skipped, secondResult.skipped].sort(),
    [false, true],
  );
});

test("SQLite queries identify unsucceeded active accounts and same-day failures across UTC, legacy timestamps, and Shanghai midnight", () => {
  const { sqlite, database } = createSqliteFixture();
  try {
    sqlite.exec(`
      INSERT INTO accounts (
        id, user_id, anyrouter_username, session_cookie, api_user, is_active, created_at, updated_at
      ) VALUES
        (1, 1, 'succeeded-iso', 'enc', '1', 1, '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z'),
        (2, 1, 'succeeded-legacy', 'enc', '2', 1, '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z'),
        (3, 1, 'succeeded-then-failed', 'enc', '3', 1, '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z'),
        (4, 1, 'failed-today', 'enc', '4', 1, '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z'),
        (5, 1, 'yesterday-only', 'enc', '5', 1, '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z'),
        (6, 1, 'inactive-failed', 'enc', '6', 0, '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z');
      INSERT INTO checkin_logs (account_id, user_id, success, message, created_at) VALUES
        (1, 1, 1, 'ok', '2026-07-14T16:00:00.000Z'),
        (2, 1, 1, 'legacy ok', '2026-07-14 16:05:00'),
        (3, 1, 1, 'ok earlier', '2026-07-15T00:10:00.000Z'),
        (3, 1, 0, 'failed later', '2026-07-15T01:10:00.000Z'),
        (4, 1, 0, 'waf blocked', '2026-07-15T00:05:00.000Z'),
        (5, 1, 1, 'just before midnight', '2026-07-14T15:59:59.000Z'),
        (5, 1, 0, 'yesterday fail', '2026-07-14T15:50:00.000Z'),
        (5, 1, 1, 'tomorrow midnight', '2026-07-15T16:00:00.000Z'),
        (6, 1, 0, 'inactive fail', '2026-07-15T00:05:00.000Z');
    `);

    const checkDate = new Date("2026-07-15T10:00:00+08:00");
    const unsucceeded = listUnsucceededActiveAccountsToday(database, checkDate);
    assert.deepEqual(
      unsucceeded.map((account) => account.id),
      [4, 5],
    );

    assert.equal(hasFailedCheckinTodayForAccounts([4, 5], database, checkDate), true);
    assert.equal(hasFailedCheckinTodayForAccounts([5], database, checkDate), false);
    assert.equal(hasFailedCheckinTodayForAccounts([], database, checkDate), false);
  } finally {
    sqlite.close();
  }
});
