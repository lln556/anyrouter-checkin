import assert from "node:assert/strict";
import test from "node:test";

import {
  createProxySettingsHandlers,
  createUserApprovalHandlers,
  resolveProxyUrl,
  validateProxyUrl,
  type PendingUserView,
  type ProxySettingView,
} from "../src/lib/admin-settings";
import type { AuthUser } from "../src/lib/auth";

const admin: AuthUser = { userId: 1, username: "admin", role: "admin" };
const member: AuthUser = { userId: 2, username: "member", role: "user" };

function request(method: string, body?: unknown) {
  return new Request("http://localhost/api/admin/settings/proxy", {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
}

async function json(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

test("proxy URL validation supports local proxy addresses and rejects unsafe shapes", () => {
  assert.equal(validateProxyUrl(""), null);
  assert.equal(validateProxyUrl(" http://127.0.0.1:7897 "), "http://127.0.0.1:7897");
  assert.equal(validateProxyUrl("socks5://127.0.0.1:7890"), "socks5://127.0.0.1:7890");

  for (const value of [
    "ftp://127.0.0.1:21",
    "http://user:pass@127.0.0.1:7897",
    "not a url",
    `http://127.0.0.1/${"a".repeat(2050)}`,
  ]) {
    assert.throws(() => validateProxyUrl(value), /代理地址/);
  }
});

test("resolveProxyUrl uses database setting first and falls back to environment", () => {
  assert.equal(resolveProxyUrl(null, "http://127.0.0.1:7897"), "http://127.0.0.1:7897");
  assert.equal(resolveProxyUrl("socks5://127.0.0.1:7890", "http://env-proxy:7897"), "socks5://127.0.0.1:7890");
  assert.equal(resolveProxyUrl("", "http://env-proxy:7897"), null);
  assert.equal(resolveProxyUrl(null, ""), null);
});

test("proxy settings handlers are admin-only and update the stored proxy", async () => {
  let stored: string | null = null;
  let closedBrowsers = 0;
  const repository = {
    getProxyUrl: () => stored,
    setProxyUrl: (value: string | null) => {
      stored = value;
    },
  };
  const handlers = createProxySettingsHandlers({
    authenticate: async () => admin,
    repository,
    envProxyUrl: () => "http://127.0.0.1:7897",
    closeBrowser: async () => {
      closedBrowsers += 1;
    },
  });

  const initial = await handlers.GET(request("GET"));
  assert.equal(initial.status, 200);
  assert.deepEqual(await json(initial), {
    setting: {
      configuredProxyUrl: null,
      effectiveProxyUrl: "http://127.0.0.1:7897",
      source: "env",
    } satisfies ProxySettingView,
  });

  const updated = await handlers.PUT(request("PUT", { proxyUrl: " socks5://127.0.0.1:7890 " }));
  assert.equal(updated.status, 200);
  assert.equal(stored, "socks5://127.0.0.1:7890");
  assert.equal(closedBrowsers, 1);
  assert.deepEqual((await json(updated)).setting, {
    configuredProxyUrl: "socks5://127.0.0.1:7890",
    effectiveProxyUrl: "socks5://127.0.0.1:7890",
    source: "database",
  });

  const disabled = await handlers.PUT(request("PUT", { proxyUrl: "" }));
  assert.equal(disabled.status, 200);
  assert.equal(stored, "");
  assert.equal(closedBrowsers, 2);
  assert.deepEqual((await json(disabled)).setting, {
    configuredProxyUrl: "",
    effectiveProxyUrl: null,
    source: "disabled",
  });

  const nonAdmin = createProxySettingsHandlers({
    authenticate: async () => member,
    repository,
  });
  assert.equal((await nonAdmin.GET(request("GET"))).status, 403);
  assert.equal((await nonAdmin.PUT(request("PUT", { proxyUrl: "" }))).status, 403);
});

test("user approval handlers list pending users and approve or reject by admin only", async () => {
  const pending: PendingUserView[] = [
    {
      id: 7,
      username: "new-user",
      role: "user",
      approvalStatus: "pending",
      createdAt: "2026-07-15T00:00:00.000Z",
    },
  ];
  const actions: Array<{ userId: number; status: "approved" | "rejected" }> = [];
  const handlers = createUserApprovalHandlers({
    authenticate: async () => admin,
    repository: {
      listPendingUsers: () => pending,
      setApprovalStatus: (userId, status) => {
        actions.push({ userId, status });
        return true;
      },
    },
  });

  const listed = await handlers.GET(request("GET"));
  assert.equal(listed.status, 200);
  assert.deepEqual(await json(listed), { users: pending });

  const approved = await handlers.POST(request("POST", { action: "approve" }), { userId: 7 });
  assert.equal(approved.status, 200);
  assert.deepEqual(actions, [{ userId: 7, status: "approved" }]);

  const rejected = await handlers.POST(request("POST", { action: "reject" }), { userId: 8 });
  assert.equal(rejected.status, 200);
  assert.deepEqual(actions.at(-1), { userId: 8, status: "rejected" });

  const nonAdmin = createUserApprovalHandlers({
    authenticate: async () => member,
    repository: {
      listPendingUsers: () => [],
      setApprovalStatus: () => true,
    },
  });
  assert.equal((await nonAdmin.GET(request("GET"))).status, 403);
  assert.equal((await nonAdmin.POST(request("POST", { action: "approve" }), { userId: 7 })).status, 403);
});
