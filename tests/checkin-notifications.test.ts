import assert from "node:assert/strict";
import test from "node:test";

import { createCheckinNotifications } from "../src/lib/checkin-notifications";
import { createScheduledCheckinRunner } from "../src/lib/cron";
import type { CheckinServiceResult } from "../src/lib/checkin-service";
import type { Account } from "../src/lib/db/schema";
import type { NotificationDispatchSummary } from "../src/lib/notification-service";

const account = { id: 7, userId: 3 } as Account;
const failedResult: CheckinServiceResult = {
  accountId: 7,
  username: "failure-is-still-a-result",
  success: false,
  message: "expired",
  balance: null,
  usedQuota: null,
  income: null,
};
const ownerDelivery = {
  success: false,
  provider: "generic" as const,
  status: 503,
  error: "unavailable",
};
const summary: NotificationDispatchSummary = { owner: ownerDelivery, administrators: [] };

test("single awaits persisted check-in before notifying and returns the owner delivery", async () => {
  const order: string[] = [];
  const wrapper = createCheckinNotifications({
    checkinAccount: async () => { order.push("checkin"); return failedResult; },
    checkinAccountsForUser: async () => [],
    notifySingle: async (ownerId, result) => {
      order.push("notify");
      assert.equal(ownerId, 3);
      assert.equal(result, failedResult);
      return summary;
    },
    notifyUserBatch: async () => summary,
  });

  const response = await wrapper.single(account);

  assert.deepEqual(order, ["checkin", "notify"]);
  assert.deepEqual(response, { result: failedResult, notification: ownerDelivery });
});

test("userBatch awaits all check-ins before notifying and returns the owner delivery", async () => {
  const order: string[] = [];
  const wrapper = createCheckinNotifications({
    checkinAccount: async () => failedResult,
    checkinAccountsForUser: async (userId) => {
      order.push(`checkin:${userId}`);
      return [failedResult];
    },
    notifySingle: async () => summary,
    notifyUserBatch: async (userId, results) => {
      order.push(`notify:${userId}`);
      assert.deepEqual(results, [failedResult]);
      return summary;
    },
  });

  const response = await wrapper.userBatch(3);

  assert.deepEqual(order, ["checkin:3", "notify:3"]);
  assert.deepEqual(response, { results: [failedResult], notification: ownerDelivery });
});

test("notification rejection is contained and never changes a check-in result", async () => {
  const wrapper = createCheckinNotifications({
    checkinAccount: async () => failedResult,
    checkinAccountsForUser: async () => [failedResult],
    notifySingle: async () => { throw new Error("unexpected notifier throw"); },
    notifyUserBatch: async () => { throw new Error("unexpected notifier throw"); },
  });

  assert.deepEqual(await wrapper.single(account), { result: failedResult, notification: null });
  assert.deepEqual(await wrapper.userBatch(3), {
    results: [failedResult],
    notification: null,
  });
});

test("scheduled runner skips duplicate triggers without check-in or notification", async () => {
  const calls: string[] = [];
  const state = { running: true };
  const run = createScheduledCheckinRunner({
    checkinAll: async () => { calls.push("checkin"); return [failedResult]; },
    notify: async () => { calls.push("notify"); },
    clock: () => new Date("2026-07-14T08:00:00.000Z"),
    logger: { log: () => undefined, warn: () => calls.push("skipped"), error: () => undefined },
    state,
  });

  assert.deepEqual(await run(), { skipped: true, results: [] });
  assert.deepEqual(calls, ["skipped"]);
  assert.equal(state.running, true);
});

test("scheduled runner awaits check-in then notification before completion and return", async () => {
  const calls: string[] = [];
  const state = { running: false };
  const run = createScheduledCheckinRunner({
    checkinAll: async () => { calls.push("checkin"); return [failedResult]; },
    notify: async (results) => {
      calls.push("notify");
      assert.deepEqual(results, [failedResult]);
    },
    clock: () => new Date("2026-07-14T08:00:00.000Z"),
    logger: {
      log: (message) => calls.push(String(message).includes("Finished") ? "complete" : "start"),
      warn: () => undefined,
      error: () => undefined,
    },
    state,
  });

  assert.deepEqual(await run(), { skipped: false, results: [failedResult] });
  assert.deepEqual(calls, ["start", "checkin", "notify", "complete"]);
  assert.equal(state.running, false);
});

test("scheduled runner contains notification throws, returns results, and releases its lock", async () => {
  const errors: unknown[][] = [];
  const state = { running: false };
  const run = createScheduledCheckinRunner({
    checkinAll: async () => [failedResult],
    notify: async () => { throw new Error("unexpected notifier throw"); },
    clock: () => new Date("2026-07-14T08:00:00.000Z"),
    logger: {
      log: () => undefined,
      warn: () => undefined,
      error: (...args) => errors.push(args),
    },
    state,
  });

  assert.deepEqual(await run(), { skipped: false, results: [failedResult] });
  assert.equal(state.running, false);
  assert.equal(errors.length, 1);
  assert.doesNotMatch(JSON.stringify(errors), /unexpected notifier throw/);
});
