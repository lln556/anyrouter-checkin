import assert from "node:assert/strict";
import test from "node:test";

import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import {
  DEFAULT_DAILY_RETRY_POLICY,
  checkinScheduleToCron,
  createCheckinScheduleHandlers,
  createCheckinScheduleRepository,
  getEffectiveCronSchedule,
  hasPrimarySchedulePassedToday,
  normalizeCheckinSchedule,
  type CheckinScheduleView,
} from "../src/lib/checkin-schedule";
import type { DailyRetrySnapshot } from "../src/lib/checkin-daily-retry";
import type { AuthUser } from "../src/lib/auth";
import * as schema from "../src/lib/db/schema";

const admin: AuthUser = { userId: 1, username: "admin", role: "admin" };
const member: AuthUser = { userId: 2, username: "member", role: "user" };

function request(method: string, body?: unknown) {
  return new Request("http://localhost/api/admin/settings/schedule", {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
}

test("daily schedule normalizes fixed Shanghai time into a cron expression", () => {
  const schedule = normalizeCheckinSchedule({ mode: "daily", time: "08:30" });

  assert.deepEqual(schedule, {
    mode: "daily",
    time: "08:30",
    timezone: "Asia/Shanghai",
    cronExpression: "30 8 * * *",
    dailyRetry: DEFAULT_DAILY_RETRY_POLICY,
  });
  assert.equal(checkinScheduleToCron(schedule), "30 8 * * *");
});

test("interval schedule is aligned to natural daily boundaries", () => {
  const schedule = normalizeCheckinSchedule({ mode: "interval", intervalHours: 6 });

  assert.deepEqual(schedule, {
    mode: "interval",
    intervalHours: 6,
    timezone: "Asia/Shanghai",
    cronExpression: "0 */6 * * *",
    dailyRetry: DEFAULT_DAILY_RETRY_POLICY,
  });
  assert.equal(checkinScheduleToCron(schedule), "0 */6 * * *");
});

test("schedule validation rejects invalid times, intervals, and retry wait ranges", () => {
  for (const input of [
    { mode: "daily", time: "24:00" },
    { mode: "daily", time: "8:00" },
    { mode: "interval", intervalHours: 0 },
    { mode: "interval", intervalHours: 5 },
    { mode: "interval", intervalHours: 25 },
    { mode: "daily", time: "08:00", dailyRetry: { enabled: true, minMinutes: 0, maxMinutes: 60 } },
    { mode: "daily", time: "08:00", dailyRetry: { enabled: true, minMinutes: 30, maxMinutes: 721 } },
    { mode: "daily", time: "08:00", dailyRetry: { enabled: true, minMinutes: 90, maxMinutes: 30 } },
    { mode: "daily", time: "08:00", dailyRetry: { enabled: true, minMinutes: 30.5, maxMinutes: 120 } },
  ]) {
    assert.throws(() => normalizeCheckinSchedule(input), /定时任务/);
  }
});

test("schedule repository defaults legacy JSON rows and persists custom dailyRetry policy", () => {
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.exec(`
    CREATE TABLE system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO system_settings VALUES (
      'checkin_schedule',
      '{"mode":"daily","time":"07:15","timezone":"Asia/Shanghai"}',
      '2026-07-01T00:00:00.000Z'
    );
  `);
  const repository = createCheckinScheduleRepository(drizzle(sqlite, { schema }));

  try {
    assert.deepEqual(repository.getSchedule(), {
      mode: "daily",
      time: "07:15",
      timezone: "Asia/Shanghai",
      cronExpression: "15 7 * * *",
      dailyRetry: { enabled: true, minMinutes: 30, maxMinutes: 120 },
    });

    const custom = normalizeCheckinSchedule({
      mode: "interval",
      intervalHours: 12,
      dailyRetry: { enabled: false, minMinutes: 15, maxMinutes: 45 },
    });
    repository.setSchedule(custom);
    assert.deepEqual(repository.getSchedule(), custom);
  } finally {
    sqlite.close();
  }
});

test("hasPrimarySchedulePassedToday and getEffectiveCronSchedule evaluate Shanghai primary windows", () => {
  const daily = normalizeCheckinSchedule({ mode: "daily", time: "08:30" });
  const interval = normalizeCheckinSchedule({ mode: "interval", intervalHours: 6 });

  assert.equal(hasPrimarySchedulePassedToday(daily, new Date("2026-07-15T08:29:59+08:00")), false);
  assert.equal(hasPrimarySchedulePassedToday(daily, new Date("2026-07-15T08:30:00+08:00")), true);
  assert.equal(hasPrimarySchedulePassedToday(interval, new Date("2026-07-15T00:00:00+08:00")), true);

  const emptyRepo = { getSchedule: () => null, setSchedule: () => undefined };
  const originalCron = process.env.CRON_SCHEDULE;
  try {
    process.env.CRON_SCHEDULE = "15 9 * * *";
    const envDaily = getEffectiveCronSchedule(emptyRepo);
    assert.deepEqual(envDaily.dailyRetry, DEFAULT_DAILY_RETRY_POLICY);
    assert.equal(envDaily.hasPrimaryWindowPassedToday(new Date("2026-07-15T09:14:00+08:00")), false);
    assert.equal(envDaily.hasPrimaryWindowPassedToday(new Date("2026-07-15T09:15:00+08:00")), true);

    process.env.CRON_SCHEDULE = "0 9 * * 1-5";
    const envCustom = getEffectiveCronSchedule(emptyRepo);
    assert.equal(envCustom.hasPrimaryWindowPassedToday(new Date("2026-07-15T23:00:00+08:00")), false);
  } finally {
    if (originalCron === undefined) delete process.env.CRON_SCHEDULE;
    else process.env.CRON_SCHEDULE = originalCron;
  }
});

test("schedule handlers are admin-only, reload runtime cron after saving, and expose retryState", async () => {
  let stored: CheckinScheduleView | null = null;
  let reloads = 0;
  let currentRetryState: DailyRetrySnapshot = {
    status: "idle",
    day: null,
    nextRetryAt: null,
    delayMinutes: null,
    pendingAccountCount: 0,
  };
  const handlers = createCheckinScheduleHandlers({
    authenticate: async () => admin,
    repository: {
      getSchedule: () => stored,
      setSchedule: (schedule) => {
        stored = schedule;
      },
    },
    reloadSchedule: () => {
      reloads += 1;
      currentRetryState = {
        status: "scheduled",
        day: "2026-07-15",
        nextRetryAt: "2026-07-15T02:00:00.000Z",
        delayMinutes: 45,
        pendingAccountCount: 2,
      };
    },
    getRetryState: () => currentRetryState,
  });

  const initial = await handlers.GET(request("GET"));
  assert.equal(initial.status, 200);
  assert.deepEqual(await initial.json(), {
    setting: {
      mode: "daily",
      time: "00:05",
      timezone: "Asia/Shanghai",
      cronExpression: "5 0 * * *",
      dailyRetry: DEFAULT_DAILY_RETRY_POLICY,
      source: "default",
    },
    retryState: {
      status: "idle",
      day: null,
      nextRetryAt: null,
      delayMinutes: null,
      pendingAccountCount: 0,
    },
  });

  const updated = await handlers.PUT(
    request("PUT", {
      mode: "interval",
      intervalHours: 6,
      dailyRetry: { enabled: true, minMinutes: 20, maxMinutes: 60 },
    }),
  );
  assert.equal(updated.status, 200);
  assert.equal(reloads, 1);
  assert.deepEqual(await updated.json(), {
    setting: {
      mode: "interval",
      intervalHours: 6,
      timezone: "Asia/Shanghai",
      cronExpression: "0 */6 * * *",
      dailyRetry: { enabled: true, minMinutes: 20, maxMinutes: 60 },
      source: "database",
    },
    retryState: {
      status: "scheduled",
      day: "2026-07-15",
      nextRetryAt: "2026-07-15T02:00:00.000Z",
      delayMinutes: 45,
      pendingAccountCount: 2,
    },
  });

  const invalid = await handlers.PUT(request("PUT", { mode: "interval", intervalHours: 5 }));
  assert.equal(invalid.status, 400);
  assert.equal(reloads, 1);

  const nonAdmin = createCheckinScheduleHandlers({
    authenticate: async () => member,
    repository: {
      getSchedule: () => stored,
      setSchedule: () => undefined,
    },
  });
  assert.equal((await nonAdmin.GET(request("GET"))).status, 403);
  assert.equal((await nonAdmin.PUT(request("PUT", { mode: "daily", time: "09:00" }))).status, 403);
});
