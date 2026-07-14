import assert from "node:assert/strict";
import test from "node:test";

import type { AuthUser } from "../src/lib/auth";
import type { NotificationSettingView } from "../src/lib/notification-settings";
import type { CheckinNotification, WebhookDeliveryResult } from "../src/lib/webhook";

process.env.DATABASE_PATH = ":memory:";

const handlersModule = import("../src/lib/notification-handlers");

const user: AuthUser = { userId: 17, username: "notify-user", role: "user" };
const emptySetting: NotificationSettingView = {
  configured: false,
  enabled: false,
  provider: null,
  maskedUrl: null,
};
const configuredSetting: NotificationSettingView = {
  configured: true,
  enabled: true,
  provider: "generic",
  maskedUrl: "https://hooks.example.com/***?key=***",
};

function request(method: string, body?: string) {
  return new Request("http://localhost/api/notification-settings", {
    method,
    ...(body === undefined
      ? {}
      : { body, headers: { "content-type": "application/json" } }),
  });
}

async function json(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

function repository(overrides: Partial<{
  getView: (userId: number) => NotificationSettingView;
  getDecrypted: (userId: number) => { url: string; enabled: boolean } | null;
  upsert: (userId: number, url: string | undefined, enabled: boolean) => unknown;
  remove: (userId: number) => unknown;
}> = {}) {
  return {
    getView: overrides.getView ?? (() => emptySetting),
    getDecrypted: overrides.getDecrypted ?? (() => null),
    upsert: overrides.upsert ?? (() => undefined),
    remove: overrides.remove ?? (() => undefined),
  };
}

test("all notification endpoints reject unauthenticated requests", async () => {
  const { createNotificationSettingsHandlers, createTestNotificationHandler } =
    await handlersModule;
  let repositoryCalls = 0;
  let deliveryCalls = 0;
  const settings = createNotificationSettingsHandlers({
    authenticate: async () => null,
    repository: repository({
      getView: () => {
        repositoryCalls += 1;
        return emptySetting;
      },
      upsert: () => {
        repositoryCalls += 1;
      },
      remove: () => {
        repositoryCalls += 1;
      },
    }),
  });
  const testHandler = createTestNotificationHandler({
    authenticate: async () => null,
    deliver: async () => {
      deliveryCalls += 1;
      return { success: true, provider: "generic", status: 204, error: null };
    },
  });

  for (const response of [
    await settings.GET(request("GET")),
    await settings.PUT(request("PUT", JSON.stringify({ enabled: true }))),
    await settings.DELETE(request("DELETE")),
    await testHandler.POST(request("POST", JSON.stringify({ url: "https://example.com/hook" }))),
  ]) {
    assert.equal(response.status, 401);
  }
  assert.equal(repositoryCalls, 0);
  assert.equal(deliveryCalls, 0);
});

test("GET scopes repository access to the authenticated user and returns only its safe view", async () => {
  const { createNotificationSettingsHandlers } = await handlersModule;
  const requestedUserIds: number[] = [];
  const handlers = createNotificationSettingsHandlers({
    authenticate: async () => user,
    repository: repository({
      getView: (userId) => {
        requestedUserIds.push(userId);
        return configuredSetting;
      },
    }),
  });

  const response = await handlers.GET(request("GET"));
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { setting: configuredSetting });
  assert.deepEqual(requestedUserIds, [user.userId]);
  assert.doesNotMatch(JSON.stringify(await handlers.GET(request("GET")).then(json)), /secret/);
});

test("PUT rejects invalid JSON, invalid schemas, unknown userId, and oversized URLs", async () => {
  const { createNotificationSettingsHandlers } = await handlersModule;
  let writes = 0;
  const handlers = createNotificationSettingsHandlers({
    authenticate: async () => user,
    repository: repository({ upsert: () => { writes += 1; } }),
  });

  for (const body of [
    "{",
    JSON.stringify({ enabled: "yes" }),
    JSON.stringify({ enabled: true, userId: 999 }),
    JSON.stringify({ enabled: true, url: "not a URL" }),
    JSON.stringify({ enabled: true, url: `https://example.com/${"a".repeat(2048)}` }),
  ]) {
    const response = await handlers.PUT(request("PUT", body));
    assert.equal(response.status, 400, body.slice(0, 80));
  }
  assert.equal(writes, 0);
});

test("PUT validates a trimmed supplied URL, writes in authenticated scope, and returns a safe view", async () => {
  const { createNotificationSettingsHandlers } = await handlersModule;
  const calls: Array<{ userId: number; url: string | undefined; enabled: boolean }> = [];
  const validated: string[] = [];
  const secretUrl = "https://hooks.example.com/private-token?key=query-secret";
  const handlers = createNotificationSettingsHandlers({
    authenticate: async () => user,
    validateTarget: async (url) => { validated.push(url); },
    repository: repository({
      upsert: (userId, url, enabled) => { calls.push({ userId, url, enabled }); },
      getView: () => configuredSetting,
    }),
  });

  const response = await handlers.PUT(
    request("PUT", JSON.stringify({ url: `  ${secretUrl}  `, enabled: true })),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(validated, [secretUrl]);
  assert.deepEqual(calls, [{ userId: user.userId, url: secretUrl, enabled: true }]);
  const payload = await json(response);
  assert.deepEqual(payload, { setting: configuredSetting });
  assert.doesNotMatch(JSON.stringify(payload), /private-token|query-secret/);
});

test("PUT preserves the stored URL when omitted and does not validate a target", async () => {
  const { createNotificationSettingsHandlers } = await handlersModule;
  const writes: unknown[][] = [];
  let validations = 0;
  const handlers = createNotificationSettingsHandlers({
    authenticate: async () => user,
    validateTarget: async () => { validations += 1; },
    repository: repository({
      upsert: (...args) => { writes.push(args); },
      getView: () => ({ ...configuredSetting, enabled: false }),
    }),
  });

  const response = await handlers.PUT(request("PUT", JSON.stringify({ enabled: false })));
  assert.equal(response.status, 200);
  assert.deepEqual(writes, [[user.userId, undefined, false]]);
  assert.equal(validations, 0);
});

test("PUT maps target and known configuration errors to safe 400 responses without writing", async () => {
  const { createNotificationSettingsHandlers } = await handlersModule;
  const { WebhookTargetError } = await import("../src/lib/webhook");
  let writes = 0;
  const targetHandlers = createNotificationSettingsHandlers({
    authenticate: async () => user,
    validateTarget: async () => { throw new WebhookTargetError("目标包含 secret.example"); },
    repository: repository({ upsert: () => { writes += 1; } }),
  });
  const targetResponse = await targetHandlers.PUT(
    request("PUT", JSON.stringify({ url: "https://secret.example/hook", enabled: true })),
  );
  assert.equal(targetResponse.status, 400);
  assert.equal(writes, 0);
  assert.doesNotMatch(JSON.stringify(await json(targetResponse)), /secret\.example/);

  const configHandlers = createNotificationSettingsHandlers({
    authenticate: async () => user,
    repository: repository({
      upsert: () => { throw new Error("Cannot enable notification settings without a webhook URL"); },
    }),
  });
  const configResponse = await configHandlers.PUT(
    request("PUT", JSON.stringify({ enabled: true })),
  );
  assert.equal(configResponse.status, 400);
  assert.doesNotMatch(JSON.stringify(await json(configResponse)), /webhook URL/i);
});

test("DELETE removes only the authenticated user's setting and remains idempotent", async () => {
  const { createNotificationSettingsHandlers } = await handlersModule;
  const removed: number[] = [];
  const handlers = createNotificationSettingsHandlers({
    authenticate: async () => user,
    repository: repository({ remove: (userId) => { removed.push(userId); } }),
  });

  for (let count = 0; count < 2; count += 1) {
    const response = await handlers.DELETE(request("DELETE"));
    assert.equal(response.status, 200);
    assert.deepEqual(await json(response), { success: true });
  }
  assert.deepEqual(removed, [user.userId, user.userId]);
});

test("test POST rejects invalid JSON, invalid schemas, and unknown userId without delivery", async () => {
  const { createTestNotificationHandler } = await handlersModule;
  let deliveries = 0;
  const handler = createTestNotificationHandler({
    authenticate: async () => user,
    deliver: async () => {
      deliveries += 1;
      return { success: true, provider: "generic", status: 204, error: null };
    },
  });

  for (const body of [
    "{",
    JSON.stringify({}),
    JSON.stringify({ url: "invalid" }),
    JSON.stringify({ url: "https://example.com/hook", userId: 999 }),
  ]) {
    const response = await handler.POST(request("POST", body));
    assert.equal(response.status, 400);
  }
  assert.equal(deliveries, 0);
});

test("test POST delivers exactly once only to the trimmed supplied URL with an isolated sample event", async () => {
  const { createTestNotificationHandler } = await handlersModule;
  const calls: Array<{ url: string; notification: CheckinNotification }> = [];
  const delivery: WebhookDeliveryResult = {
    success: true,
    provider: "generic",
    status: 204,
    error: null,
  };
  const handler = createTestNotificationHandler({
    authenticate: async () => user,
    deliver: async (url, notification) => {
      calls.push({ url, notification });
      return delivery;
    },
  });
  const secretUrl = "https://hooks.example.com/test-secret";

  const response = await handler.POST(
    request("POST", JSON.stringify({ url: ` ${secretUrl} ` })),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), { delivery });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, secretUrl);
  assert.equal(calls[0].notification.event, "test");
  assert.equal(calls[0].notification.total, 1);
  assert.equal(calls[0].notification.succeeded, 1);
  assert.equal(calls[0].notification.failed, 0);
  assert.equal(calls[0].notification.results.length, 1);
  assert.equal(calls[0].notification.results[0].ownerUsername, undefined);
  assert.equal(Number.isNaN(Date.parse(calls[0].notification.occurredAt)), false);
});

test("test POST can deliver to the authenticated user's saved URL without returning it", async () => {
  const { createTestNotificationHandler } = await handlersModule;
  const calls: Array<{ url: string; notification: CheckinNotification }> = [];
  const delivery: WebhookDeliveryResult = {
    success: true,
    provider: "wecom",
    status: 200,
    error: null,
  };
  const savedUrl = "https://hooks.example.com/saved-secret?key=query-secret";
  const requestedUserIds: number[] = [];
  const handler = createTestNotificationHandler({
    authenticate: async () => user,
    repository: repository({
      getDecrypted: (userId) => {
        requestedUserIds.push(userId);
        return { url: savedUrl, enabled: true };
      },
    }),
    deliver: async (url, notification) => {
      calls.push({ url, notification });
      return delivery;
    },
  });

  const response = await handler.POST(request("POST", JSON.stringify({})));

  assert.equal(response.status, 200);
  const payload = await json(response);
  assert.deepEqual(payload, { delivery });
  assert.doesNotMatch(JSON.stringify(payload), /saved-secret|query-secret|hooks\.example/);
  assert.deepEqual(requestedUserIds, [user.userId]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, savedUrl);
  assert.equal(calls[0].notification.event, "test");
});

test("test POST rejects saved-setting delivery when no webhook is configured or enabled", async () => {
  const { createTestNotificationHandler } = await handlersModule;
  let deliveries = 0;

  for (const stored of [null, { url: "https://hooks.example.com/saved", enabled: false }]) {
    const handler = createTestNotificationHandler({
      authenticate: async () => user,
      repository: repository({ getDecrypted: () => stored }),
      deliver: async () => {
        deliveries += 1;
        return { success: true, provider: "generic", status: 204, error: null };
      },
    });

    const response = await handler.POST(request("POST", JSON.stringify({})));
    assert.equal(response.status, 400);
    assert.doesNotMatch(JSON.stringify(await json(response)), /hooks\.example/);
  }

  assert.equal(deliveries, 0);
});

test("test POST maps delivery failures to 422 and target errors to a secret-free 400", async () => {
  const { createTestNotificationHandler } = await handlersModule;
  const { WebhookTargetError } = await import("../src/lib/webhook");
  const failure: WebhookDeliveryResult = {
    success: false,
    provider: "generic",
    status: 503,
    error: "回调返回 HTTP 503",
  };
  const failureHandler = createTestNotificationHandler({
    authenticate: async () => user,
    deliver: async () => failure,
  });
  const failureResponse = await failureHandler.POST(
    request("POST", JSON.stringify({ url: "https://example.com/hook" })),
  );
  assert.equal(failureResponse.status, 422);
  assert.deepEqual(await json(failureResponse), { delivery: failure, error: failure.error });

  const targetHandler = createTestNotificationHandler({
    authenticate: async () => user,
    deliver: async () => { throw new WebhookTargetError("private-secret-host"); },
  });
  const targetResponse = await targetHandler.POST(
    request("POST", JSON.stringify({ url: "https://example.com/private-secret" })),
  );
  assert.equal(targetResponse.status, 400);
  assert.doesNotMatch(JSON.stringify(await json(targetResponse)), /private-secret/);
});
