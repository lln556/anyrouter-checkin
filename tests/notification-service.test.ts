import assert from "node:assert/strict";
import test from "node:test";

import {
  createNotificationService,
  type NotificationServiceDependencies,
} from "../src/lib/notification-service";
import type { CheckinServiceResult } from "../src/lib/checkin-service";
import type {
  CheckinNotification,
  WebhookDeliveryResult,
} from "../src/lib/webhook";

const delivered: WebhookDeliveryResult = {
  success: true,
  provider: "generic",
  status: 204,
  error: null,
};

const results: CheckinServiceResult[] = [
  { accountId: 10, username: "alpha", success: true, message: "ok", balance: 12.5, usedQuota: 2, income: 5 },
  { accountId: 20, username: "beta", success: false, message: "expired", balance: null, usedQuota: null, income: null },
  { accountId: 30, username: "gamma", success: true, message: "ok", balance: 8, usedQuota: 3, income: 5 },
];

function fixture(overrides: Partial<NotificationServiceDependencies> = {}) {
  const calls: Array<{ url: string; notification: CheckinNotification }> = [];
  const logs: unknown[][] = [];
  const users = new Map([
    [1, { userId: 1, username: "owner-one" }],
    [2, { userId: 2, username: "owner-two" }],
    [90, { userId: 90, username: "admin-one" }],
    [91, { userId: 91, username: "admin-two" }],
  ]);
  const settings = new Map<number, { url: string; enabled: boolean }>([
    [1, { url: "https://hooks.example.com/owner-secret", enabled: true }],
    [2, { url: "https://hooks.example.com/owner-two-secret", enabled: true }],
    [90, { url: "https://hooks.example.com/admin-secret", enabled: true }],
    [91, { url: "https://hooks.example.com/admin-two-secret", enabled: true }],
  ]);
  const dependencies: NotificationServiceDependencies = {
    getUser: async (userId) => users.get(userId) ?? null,
    getAccountOwners: async (accountIds) =>
      accountIds.flatMap((accountId) => {
        const userId = accountId === 10 ? 1 : accountId === 20 || accountId === 30 ? 2 : null;
        const user = userId === null ? null : users.get(userId);
        return user && userId !== null
          ? [{ accountId, userId, ownerUsername: user.username }]
          : [];
      }),
    listAdministrators: async () => [users.get(90)!, users.get(91)!],
    getSetting: async (userId) => settings.get(userId) ?? null,
    deliver: async (url, notification) => {
      calls.push({ url, notification });
      return delivered;
    },
    clock: () => new Date("2026-07-14T08:00:00.000Z"),
    logger: { error: (...args) => logs.push(args) },
    ...overrides,
  };
  return { calls, logs, service: createNotificationService(dependencies) };
}

test("single sends an isolated owner payload and an owner-labelled payload to every admin", async () => {
  const { calls, service } = fixture();

  const summary = await service.notifySingle(1, results[0]);

  assert.deepEqual(summary, {
    owner: delivered,
    administrators: [
      { userId: 90, delivery: delivered },
      { userId: 91, delivery: delivered },
    ],
  });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].notification, {
    schemaVersion: 1,
    event: "single",
    eventLabel: "用户单账号签到",
    triggeredBy: "user",
    occurredAt: "2026-07-14 16:00:00",
    timezone: "Asia/Shanghai",
    total: 1,
    succeeded: 1,
    failed: 0,
    results: [{
      accountId: 10,
      username: "alpha",
      success: true,
      status: "success",
      message: "ok",
      balance: 12.5,
      usedQuota: 2,
      income: 5,
    }],
  });
  for (const adminCall of calls.slice(1)) {
    assert.equal(adminCall.notification.results[0].ownerUsername, "owner-one");
  }
});

test("user batch sends one summary and never includes another user's results in the owner payload", async () => {
  const { calls, service } = fixture();

  await service.notifyUserBatch(2, results.slice(1));

  const owner = calls[0].notification;
  assert.equal(owner.event, "user_batch");
  assert.deepEqual(
    owner.results.map((result) => result.username),
    ["beta", "gamma"],
  );
  assert.equal(owner.results.every((result) => result.ownerUsername === undefined), true);
  assert.deepEqual(
    { total: owner.total, succeeded: owner.succeeded, failed: owner.failed },
    { total: 2, succeeded: 1, failed: 1 },
  );
  assert.deepEqual(owner.results.map((result) => result.status), ["failed", "success"]);
  assert.equal(owner.triggeredBy, "user");
});

test("scheduled groups owners and gives each admin one all-results summary", async () => {
  const { calls, service } = fixture();

  const summaries = await service.notifyScheduled(results);

  assert.equal(summaries.length, 2);
  assert.equal(calls.length, 4);
  const ownerOne = calls.find((call) => call.url.includes("owner-secret"))!.notification;
  const ownerTwo = calls.find((call) => call.url.includes("owner-two-secret"))!.notification;
  assert.deepEqual(ownerOne.results.map((result) => result.username), ["alpha"]);
  assert.deepEqual(ownerTwo.results.map((result) => result.username), ["beta", "gamma"]);
  assert.equal(ownerOne.results.some((result) => result.ownerUsername !== undefined), false);
  assert.equal(ownerOne.triggeredBy, "system");
  assert.equal(ownerTwo.results.some((result) => result.status === "failed"), true);
  for (const admin of calls.filter((call) => call.url.includes("admin"))) {
    assert.deepEqual(
      admin.notification.results.map((result) => result.ownerUsername),
      ["owner-one", "owner-two", "owner-two"],
    );
  }
});

test("a scheduled admin-owner receives one full administrator payload instead of an owner subset", async () => {
  const { calls, service } = fixture({
    getAccountOwners: async (accountIds) =>
      accountIds.map((accountId) => accountId === 10
        ? { accountId, userId: 90, ownerUsername: "admin-one" }
        : { accountId, userId: 2, ownerUsername: "owner-two" }),
  });

  const summaries = await service.notifyScheduled(results);

  const adminOwnerCalls = calls.filter((call) => call.url.includes("admin-secret"));
  assert.equal(adminOwnerCalls.length, 1);
  assert.equal(adminOwnerCalls[0].notification.total, 3);
  assert.deepEqual(
    adminOwnerCalls[0].notification.results.map((result) => result.ownerUsername),
    ["admin-one", "owner-two", "owner-two"],
  );
  assert.equal(calls.filter((call) => call.url.includes("owner-two-secret")).length, 1);
  assert.equal(summaries.some((summary) => summary.owner === delivered), true);
});

test("multiple scheduled admin-owners each receive exactly one full administrator payload", async () => {
  const { calls, service } = fixture({
    getAccountOwners: async (accountIds) =>
      accountIds.map((accountId) => accountId === 10
        ? { accountId, userId: 90, ownerUsername: "admin-one" }
        : { accountId, userId: 91, ownerUsername: "admin-two" }),
  });

  await service.notifyScheduled(results);

  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.notification.total, 3);
    assert.deepEqual(
      call.notification.results.map((result) => result.ownerUsername),
      ["admin-one", "admin-two", "admin-two"],
    );
  }
});

test("an administrator who owns the results receives only the owner delivery", async () => {
  const { calls, service } = fixture({
    listAdministrators: async () => [
      { userId: 1, username: "owner-one" },
      { userId: 90, username: "admin-one" },
    ],
  });

  const summary = await service.notifySingle(1, results[0]);

  assert.equal(calls.length, 2);
  assert.deepEqual(summary.administrators.map((item) => item.userId), [90]);
});

test("administrator callback receives a failed user-triggered check-in when the owner has no webhook", async () => {
  const { calls, service } = fixture({
    listAdministrators: async () => [{ userId: 90, username: "admin-one" }],
    getSetting: async (userId) => userId === 90
      ? { url: "https://hooks.example.com/admin-secret", enabled: true }
      : null,
  });

  await service.notifySingle(1, results[1]);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].notification.triggeredBy, "user");
  assert.equal(calls[0].notification.failed, 1);
  assert.deepEqual(calls[0].notification.results.map((result) => result.status), ["failed"]);
});

test("administrator callback receives every success and failure from scheduled check-ins", async () => {
  const { calls, service } = fixture({
    listAdministrators: async () => [{ userId: 90, username: "admin-one" }],
    getSetting: async (userId) => userId === 90
      ? { url: "https://hooks.example.com/admin-secret", enabled: true }
      : null,
  });

  await service.notifyScheduled(results);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].notification.event, "scheduled");
  assert.equal(calls[0].notification.triggeredBy, "system");
  assert.deepEqual(
    calls[0].notification.results.map((result) => result.status),
    ["success", "failed", "success"],
  );
});

test("missing and disabled settings do not produce deliveries", async () => {
  const { calls, service } = fixture({
    getSetting: async (userId) =>
      userId === 1
        ? { url: "https://hooks.example.com/disabled-secret", enabled: false }
        : null,
  });

  const summary = await service.notifySingle(1, results[0]);

  assert.deepEqual(summary, { owner: null, administrators: [] });
  assert.equal(calls.length, 0);
});

test("delivery failures and throws are isolated between recipients", async () => {
  const calls: number[] = [];
  const { service } = fixture({
    deliver: async (_url, _notification) => {
      const number = calls.push(calls.length + 1);
      if (number === 1) return { ...delivered, success: false, status: 503, error: "unavailable" };
      if (number === 2) throw new Error("transport secret detail");
      return delivered;
    },
  });

  const summary = await service.notifySingle(1, results[0]);

  assert.equal(calls.length, 3);
  assert.equal(summary.owner?.success, false);
  assert.equal(summary.administrators.length, 2);
  assert.equal(summary.administrators[0].delivery.success, false);
  assert.equal(summary.administrators[1].delivery.success, true);
});

test("setting decryption errors become safe failures and do not stop other recipients", async () => {
  const { calls, logs, service } = fixture({
    getSetting: async (userId) => {
      if (userId === 1) throw new Error("ciphertext super-secret");
      return { url: `https://hooks.example.com/user-${userId}-secret`, enabled: true };
    },
  });

  const summary = await service.notifySingle(1, results[0]);

  assert.equal(summary.owner?.success, false);
  assert.equal(summary.administrators.length, 2);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(logs), /ciphertext super-secret|owner-secret|admin-secret/);
});

test("missing scheduled owner mappings are excluded from owners and safely labelled for admins", async () => {
  const { calls, logs, service } = fixture();

  await service.notifyScheduled([...results, {
    accountId: 999,
    username: "orphan",
    success: false,
    message: "not mapped",
    balance: null,
    usedQuota: null,
    income: null,
  }]);

  assert.equal(calls.filter((call) => call.url.includes("owner-")).length, 2);
  for (const admin of calls.filter((call) => call.url.includes("admin"))) {
    assert.equal(admin.notification.results.at(-1)?.ownerUsername, "unknown");
  }
  assert.match(JSON.stringify(logs), /账号所有者映射缺失/);
  assert.doesNotMatch(JSON.stringify(logs), /orphan|not mapped/);
});

test("account-owner query failures are contained while administrators still receive unknown-owner summaries", async () => {
  const { calls, logs, service } = fixture({
    getAccountOwners: async () => { throw new Error("database connection secret"); },
  });

  const summaries = await service.notifyScheduled(results);

  assert.deepEqual(summaries, []);
  assert.equal(calls.length, 2);
  assert.equal(calls.every((call) =>
    call.notification.results.every((result) => result.ownerUsername === "unknown")), true);
  assert.doesNotMatch(JSON.stringify(logs), /database connection secret/);
});

test("administrator query failures are contained and do not block owner delivery", async () => {
  const { calls, logs, service } = fixture({
    listAdministrators: async () => { throw new Error("admin query secret"); },
  });

  const summary = await service.notifySingle(1, results[0]);

  assert.equal(calls.length, 1);
  assert.equal(summary.owner?.success, true);
  assert.deepEqual(summary.administrators, []);
  assert.doesNotMatch(JSON.stringify(logs), /admin query secret/);
});

test("empty scheduled results send nothing", async () => {
  const { calls, service } = fixture();
  assert.deepEqual(await service.notifyScheduled([]), []);
  assert.equal(calls.length, 0);
});

test("logged delivery metadata masks URLs and omits thrown error details", async () => {
  const secret = "do-not-log-this-token";
  const { logs, service } = fixture({
    getSetting: async () => ({
      url: `https://hooks.example.com/${secret}/callback?key=${secret}`,
      enabled: true,
    }),
    deliver: async () => { throw new Error(`network failure for ${secret}`); },
  });

  await service.notifySingle(1, results[0]);

  const serialized = JSON.stringify(logs);
  assert.doesNotMatch(serialized, new RegExp(secret));
  assert.match(serialized, /userId/);
  assert.match(serialized, /maskedUrl/);
  assert.match(serialized, /provider/);
  assert.match(serialized, /status/);
});
