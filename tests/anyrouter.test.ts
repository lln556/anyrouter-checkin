import assert from "node:assert/strict";
import test from "node:test";
import type { BrowserContext } from "playwright";

import {
  checkinAnyRouterWithStats,
  getAnyRouterProfile,
  isAccessTokenScopeFailure,
  isAlreadyCheckedIn,
  isAuthenticationFailure,
  isCheckinSuccessful,
  isTurnstileFailure,
  normalizeAccessToken,
  parseAccountStatsPayload,
  parseCheckinAwardPayload,
  parseCheckinStatusPayload,
  parseProfilePayload,
} from "../src/lib/anyrouter";
import { isRetryableCheckinFailure, isRiskControlFailure } from "../src/lib/checkin-retry";

const VALID_TOKEN = "nap_0123456789abcdef_ABCDEF-0123";

type CapturedRequest = {
  path: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  credentials: string | undefined;
};

type FakeResponse = {
  status: number;
  body: unknown;
};

function createFakeContext(handler: (request: CapturedRequest) => FakeResponse) {
  const requests: CapturedRequest[] = [];
  let closedPages = 0;
  let gotoCalls = 0;

  const page = {
    goto: async () => {
      gotoCalls += 1;
    },
    waitForLoadState: async () => undefined,
    close: async () => {
      closedPages += 1;
    },
    evaluate: async <Arg, Result>(
      fn: (arg: Arg) => Promise<Result>,
      arg: Arg,
    ): Promise<Result> => {
      const originalFetch = globalThis.fetch;
      const originalWindow = (globalThis as { window?: unknown }).window;
      (globalThis as { window?: unknown }).window = {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      };
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const path =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        const headers: Record<string, string> = {};
        if (init?.headers) {
          if (init.headers instanceof Headers) {
            init.headers.forEach((value, key) => {
              headers[key] = value;
            });
          } else if (Array.isArray(init.headers)) {
            for (const [key, value] of init.headers) headers[key] = value;
          } else {
            Object.assign(headers, init.headers);
          }
        }
        const captured: CapturedRequest = {
          path,
          method: init?.method ?? "GET",
          headers,
          body: typeof init?.body === "string" ? init.body : undefined,
          credentials: init?.credentials,
        };
        requests.push(captured);
        const res = handler(captured);
        const text = typeof res.body === "string" ? res.body : JSON.stringify(res.body);
        return {
          status: res.status,
          ok: res.status >= 200 && res.status < 300,
          text: async () => text,
        } as Response;
      }) as typeof fetch;

      try {
        return await fn(arg);
      } finally {
        globalThis.fetch = originalFetch;
        if (originalWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = originalWindow;
        }
      }
    },
  };

  const context = {
    newPage: async () => page,
  } as unknown as BrowserContext;

  return {
    context,
    requests,
    getClosedPages: () => closedPages,
    getGotoCalls: () => gotoCalls,
  };
}

function hasHeader(headers: Record<string, string>, name: string) {
  const target = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

test("normalizeAccessToken parses valid PAT formats and rejects invalid or legacy values", () => {
  assert.equal(normalizeAccessToken(VALID_TOKEN), VALID_TOKEN);
  assert.equal(normalizeAccessToken(`  \uFEFF${VALID_TOKEN}  `), VALID_TOKEN);
  assert.equal(normalizeAccessToken(`Bearer ${VALID_TOKEN}`), VALID_TOKEN);
  assert.equal(normalizeAccessToken(`bearer   ${VALID_TOKEN}`), VALID_TOKEN);
  assert.equal(normalizeAccessToken(`"${VALID_TOKEN}"`), VALID_TOKEN);
  assert.equal(normalizeAccessToken(`'Bearer ${VALID_TOKEN}'`), VALID_TOKEN);
  assert.equal(normalizeAccessToken(`Bearer "${VALID_TOKEN}"`), VALID_TOKEN);
  assert.equal(normalizeAccessToken(`\n  Bearer ${VALID_TOKEN}\nextra line`), VALID_TOKEN);

  assert.equal(normalizeAccessToken("session=abc123def456ghi789"), null);
  assert.equal(normalizeAccessToken("nap_short"), null);
  assert.equal(normalizeAccessToken(`nap_${"a".repeat(257)}`), null);
  assert.equal(normalizeAccessToken(`${VALID_TOKEN} trailing`), null);
  assert.equal(normalizeAccessToken(`${VALID_TOKEN}\u0007`), null);
  assert.equal(normalizeAccessToken("nap_invalid$char0123456789"), null);
  assert.equal(normalizeAccessToken("   "), null);
});

test("payload parsers and classifiers handle new-api v1.0.0-rc.52 response shapes", () => {
  assert.deepEqual(
    parseProfilePayload({
      success: true,
      data: { id: 98765, username: "alice", quota: 5_000_000, used_quota: 1_000_000 },
    }),
    { username: "alice", balance: 10, usedQuota: 2, apiUser: "98765" },
  );
  assert.deepEqual(
    parseAccountStatsPayload({
      success: true,
      data: { quota: 17_500_000, used_quota: 1_000_000 },
    }),
    { balance: 35, usedQuota: 2 },
  );

  assert.deepEqual(
    parseCheckinStatusPayload({
      success: true,
      data: {
        enabled: true,
        stats: {
          checked_in_today: true,
          records: [
            { checkin_date: "2026-07-30", quota_awarded: 5_000_000 },
            { checkin_date: "2026-07-31", quota_awarded: 12_500_000 },
          ],
        },
      },
    }),
    { enabled: true, checkedInToday: true, todayAwarded: 25 },
  );
  assert.deepEqual(
    parseCheckinStatusPayload({
      success: true,
      data: {
        enabled: true,
        stats: {
          checked_in_today: false,
          records: [{ checkin_date: "2026-07-30", quota_awarded: 5_000_000 }],
        },
      },
    }),
    { enabled: true, checkedInToday: false, todayAwarded: null },
  );
  assert.equal(
    parseCheckinStatusPayload({
      success: false,
      message: "Check-in feature is not enabled",
    }),
    null,
  );

  assert.equal(
    parseCheckinAwardPayload({
      success: true,
      data: { checkin_date: "2026-07-31", quota_awarded: 12_500_000 },
    }),
    25,
  );
  assert.equal(
    parseCheckinAwardPayload({
      success: false,
      message: "Already checked in today",
      message_key: "Already checked in today",
    }),
    null,
  );

  const alreadyBody = {
    message: "Already checked in today",
    message_key: "Already checked in today",
    success: false,
  };
  assert.equal(isAlreadyCheckedIn(alreadyBody), true);
  assert.equal(isCheckinSuccessful(alreadyBody), true);

  const turnstileBody = { success: false, message: "Turnstile token is empty" };
  assert.equal(isTurnstileFailure(turnstileBody), true);
  assert.equal(isCheckinSuccessful(turnstileBody), false);

  const scopeDeniedBody = {
    success: false,
    code: "ACCESS_TOKEN_SCOPE_DENIED",
    message: "Access token lacks the required permission: wallet:write",
  };
  assert.equal(isAccessTokenScopeFailure(403, scopeDeniedBody), true);
  assert.equal(isAuthenticationFailure(403, scopeDeniedBody), false);
  assert.equal(
    isAccessTokenScopeFailure(403, {
      message: "AnyRouter 防护返回 403 Forbidden，可能是请求过于频繁、代理 IP 被限制或风控拦截",
    }),
    false,
  );
});

test("getAnyRouterProfile authenticates with Bearer PAT and no New-Api-User header", async () => {
  const fake = createFakeContext((request) => {
    assert.equal(request.method, "GET");
    assert.equal(request.path, "/api/user/self");
    return {
      status: 200,
      body: {
        success: true,
        data: { id: 4242, username: "pat-user", quota: 2_500_000, used_quota: 500_000 },
      },
    };
  });

  const result = await getAnyRouterProfile(fake.context, { accessToken: `Bearer ${VALID_TOKEN}` });
  assert.equal(result.success, true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, {
    username: "pat-user",
    balance: 5,
    usedQuota: 1,
    apiUser: "4242",
  });
  assert.equal(fake.requests.length, 1);
  assert.equal(fake.requests[0]!.headers.Authorization, `Bearer ${VALID_TOKEN}`);
  assert.equal(hasHeader(fake.requests[0]!.headers, "New-Api-User"), false);
  assert.equal(hasHeader(fake.requests[0]!.headers, "X-Requested-With"), false);
  assert.equal(fake.getClosedPages(), 1);
});

test("checkinAnyRouterWithStats executes new check-in sequence and computes awarded quota", async () => {
  let selfCalls = 0;
  const fake = createFakeContext((request) => {
    if (request.method === "GET" && request.path === "/api/user/self") {
      selfCalls += 1;
      return {
        status: 200,
        body: {
          success: true,
          data: {
            id: 1001,
            username: "alice",
            quota: selfCalls === 1 ? 5_000_000 : 17_500_000,
            used_quota: 1_000_000,
          },
        },
      };
    }
    if (request.method === "GET" && /^\/api\/user\/checkin\?month=\d{4}-\d{2}$/.test(request.path)) {
      return {
        status: 200,
        body: {
          success: true,
          data: {
            enabled: true,
            stats: {
              checked_in_today: false,
              records: [],
            },
          },
        },
      };
    }
    if (request.method === "POST" && request.path === "/api/user/checkin") {
      return {
        status: 200,
        body: {
          success: true,
          message: "",
          data: {
            checkin_date: "2026-07-31",
            quota_awarded: 12_500_000,
          },
        },
      };
    }
    throw new Error(`Unexpected request: ${request.method} ${request.path}`);
  });

  const result = await checkinAnyRouterWithStats(fake.context, { accessToken: VALID_TOKEN });

  assert.equal(result.success, true);
  assert.equal(result.status, 200);
  assert.equal(result.data?.awarded, 25);
  assert.deepEqual(result.data?.before, { balance: 10, usedQuota: 2 });
  assert.deepEqual(result.data?.after, { balance: 35, usedQuota: 2 });
  assert.match(result.message, /25/);

  assert.equal(fake.requests.length, 4);
  assert.equal(`${fake.requests[0]!.method} ${fake.requests[0]!.path}`, "GET /api/user/self");
  assert.match(`${fake.requests[1]!.method} ${fake.requests[1]!.path}`, /^GET \/api\/user\/checkin\?month=\d{4}-\d{2}$/);
  assert.equal(`${fake.requests[2]!.method} ${fake.requests[2]!.path}`, "POST /api/user/checkin");
  assert.equal(`${fake.requests[3]!.method} ${fake.requests[3]!.path}`, "GET /api/user/self");

  for (const req of fake.requests) {
    assert.equal(req.headers.Authorization, `Bearer ${VALID_TOKEN}`);
    assert.equal(hasHeader(req.headers, "New-Api-User"), false);
    assert.equal(hasHeader(req.headers, "X-Requested-With"), false);
    assert.equal(req.body, undefined);
    assert.equal(hasHeader(req.headers, "Content-Type"), false);
  }
  assert.equal(fake.getClosedPages(), 1);
});

test("checkinAnyRouterWithStats skips POST when GET /api/user/checkin reports checked_in_today", async () => {
  const fake = createFakeContext((request) => {
    if (request.method === "GET" && request.path === "/api/user/self") {
      return {
        status: 200,
        body: { success: true, data: { id: 1001, username: "alice", quota: 17_500_000, used_quota: 1_000_000 } },
      };
    }
    if (request.method === "GET" && request.path.startsWith("/api/user/checkin?month=")) {
      return {
        status: 200,
        body: {
          success: true,
          data: {
            enabled: true,
            stats: {
              checked_in_today: true,
              records: [{ checkin_date: "2026-07-31", quota_awarded: 12_500_000 }],
            },
          },
        },
      };
    }
    throw new Error(`Should not be called: ${request.method} ${request.path}`);
  });

  const result = await checkinAnyRouterWithStats(fake.context, { accessToken: VALID_TOKEN });
  assert.equal(result.success, true);
  assert.equal(result.message, "今日已签到");
  assert.equal(result.data?.awarded, 0);
  assert.equal(result.data?.alreadyCheckedIn, true);
  assert.deepEqual(result.data?.before, { balance: 35, usedQuota: 2 });
  assert.deepEqual(result.data?.after, { balance: 35, usedQuota: 2 });
  assert.equal(fake.requests.some((req) => req.method === "POST"), false);
  assert.equal(fake.requests.length, 2);
});

test("checkinAnyRouterWithStats treats POST already-checked-in race response as success with 0 award", async () => {
  const fake = createFakeContext((request) => {
    if (request.method === "GET" && request.path === "/api/user/self") {
      return {
        status: 200,
        body: { success: true, data: { id: 1001, username: "alice", quota: 10_000_000, used_quota: 500_000 } },
      };
    }
    if (request.method === "GET" && request.path.startsWith("/api/user/checkin?month=")) {
      return {
        status: 200,
        body: { success: true, data: { enabled: true, stats: { checked_in_today: false, records: [] } } },
      };
    }
    if (request.method === "POST" && request.path === "/api/user/checkin") {
      return {
        status: 200,
        body: {
          message: "Already checked in today",
          message_key: "Already checked in today",
          success: false,
        },
      };
    }
    throw new Error(`Unexpected request: ${request.method} ${request.path}`);
  });

  const result = await checkinAnyRouterWithStats(fake.context, { accessToken: VALID_TOKEN });
  assert.equal(result.success, true);
  assert.equal(result.message, "今日已签到");
  assert.equal(result.data?.awarded, 0);
  assert.equal(result.data?.alreadyCheckedIn, true);
  assert.deepEqual(result.data?.before, { balance: 20, usedQuota: 1 });
  assert.deepEqual(result.data?.after, { balance: 20, usedQuota: 1 });
});

test("checkinAnyRouterWithStats surfaces 403 ACCESS_TOKEN_SCOPE_DENIED as non-retryable permission failure", async () => {
  const fake = createFakeContext((request) => {
    if (request.method === "GET" && request.path === "/api/user/self") {
      return {
        status: 200,
        body: { success: true, data: { id: 1001, username: "alice", quota: 5_000_000, used_quota: 0 } },
      };
    }
    if (request.method === "GET" && request.path.startsWith("/api/user/checkin?month=")) {
      return {
        status: 200,
        body: { success: true, data: { enabled: true, stats: { checked_in_today: false, records: [] } } },
      };
    }
    if (request.method === "POST" && request.path === "/api/user/checkin") {
      return {
        status: 403,
        body: {
          success: false,
          code: "ACCESS_TOKEN_SCOPE_DENIED",
          message: "Access token lacks the required permission: wallet:write",
        },
      };
    }
    throw new Error(`Unexpected request: ${request.method} ${request.path}`);
  });

  const result = await checkinAnyRouterWithStats(fake.context, { accessToken: VALID_TOKEN });
  assert.equal(result.success, false);
  assert.equal(result.status, 403);
  assert.equal(result.failureKind, "scope");
  assert.match(result.message, /wallet:write/);
  assert.match(result.message, /缺少权限/);
  assert.equal(isRiskControlFailure(result.status, result.message, result.failureKind), false);
  assert.equal(isRetryableCheckinFailure(result.status, result.message, result.failureKind), false);
});

test("checkinAnyRouterWithStats surfaces Turnstile failure as non-retryable", async () => {
  const fake = createFakeContext((request) => {
    if (request.method === "GET" && request.path === "/api/user/self") {
      return {
        status: 200,
        body: { success: true, data: { id: 1001, username: "alice", quota: 5_000_000, used_quota: 0 } },
      };
    }
    if (request.method === "GET" && request.path.startsWith("/api/user/checkin?month=")) {
      return {
        status: 200,
        body: { success: true, data: { enabled: true, stats: { checked_in_today: false, records: [] } } },
      };
    }
    if (request.method === "POST" && request.path === "/api/user/checkin") {
      return {
        status: 400,
        body: {
          success: false,
          message: "Turnstile token is empty",
        },
      };
    }
    throw new Error(`Unexpected request: ${request.method} ${request.path}`);
  });

  const result = await checkinAnyRouterWithStats(fake.context, { accessToken: VALID_TOKEN });
  assert.equal(result.success, false);
  assert.equal(result.status, 400);
  assert.equal(result.failureKind, "turnstile");
  assert.match(result.message, /Turnstile/);
  assert.match(result.message, /人机验证/);
  assert.equal(isRiskControlFailure(result.status, result.message, result.failureKind), false);
  assert.equal(isRetryableCheckinFailure(result.status, result.message, result.failureKind), false);
});

test("checkinAnyRouterWithStats preserves typed auth failureKind even on non-standard 403 error code", async () => {
  const fake = createFakeContext((request) => {
    if (request.method === "GET" && request.path === "/api/user/self") {
      return {
        status: 403,
        body: {
          success: false,
          code: "AUTH_USER_DISABLED",
          message: "User has been banned",
        },
      };
    }
    throw new Error(`Should not be called: ${request.method} ${request.path}`);
  });

  const result = await checkinAnyRouterWithStats(fake.context, { accessToken: VALID_TOKEN });
  assert.equal(result.success, false);
  assert.equal(result.status, 403);
  assert.equal(result.failureKind, "auth");
  assert.equal(isRiskControlFailure(result.status, result.message, result.failureKind), false);
  assert.equal(isRetryableCheckinFailure(result.status, result.message, result.failureKind), false);
  assert.equal(fake.requests.length, 1);
});

test("checkinAnyRouterWithStats returns early on 401 from /api/user/self without calling /api/user/checkin", async () => {
  const fake = createFakeContext((request) => {
    if (request.method === "GET" && request.path === "/api/user/self") {
      return {
        status: 401,
        body: {
          success: false,
          code: "AUTH_UNAUTHORIZED",
          message: "Invalid access token",
        },
      };
    }
    throw new Error(`Should not be called: ${request.method} ${request.path}`);
  });

  const result = await checkinAnyRouterWithStats(fake.context, { accessToken: VALID_TOKEN });
  assert.equal(result.success, false);
  assert.equal(result.status, 401);
  assert.equal(result.failureKind, "auth");
  assert.equal(fake.requests.length, 1);
  assert.equal(fake.requests[0]!.path, "/api/user/self");
});

test("checkinAnyRouterWithStats rejects legacy session values before opening a page", async () => {
  let openedPages = 0;
  const context = {
    newPage: async () => {
      openedPages += 1;
      throw new Error("should not open page");
    },
  } as unknown as BrowserContext;

  await assert.rejects(
    () => checkinAnyRouterWithStats(context, { accessToken: "session=legacy_cookie_value" }),
    /nap_/,
  );
  assert.equal(openedPages, 0);
});

test("checkinAnyRouterWithStats fails clearly when check-in feature is disabled", async () => {
  const fake = createFakeContext((request) => {
    if (request.method === "GET" && request.path === "/api/user/self") {
      return {
        status: 200,
        body: { success: true, data: { id: 1001, username: "alice", quota: 5_000_000, used_quota: 0 } },
      };
    }
    if (request.method === "GET" && request.path.startsWith("/api/user/checkin?month=")) {
      return {
        status: 200,
        body: { success: true, data: { enabled: false, stats: null } },
      };
    }
    throw new Error(`Should not be called: ${request.method} ${request.path}`);
  });

  const result = await checkinAnyRouterWithStats(fake.context, { accessToken: VALID_TOKEN });
  assert.equal(result.success, false);
  assert.equal(result.message, "AnyRouter 未开启签到功能");
  assert.equal(fake.requests.length, 2);
});
