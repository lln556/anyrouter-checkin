import assert from "node:assert/strict";
import test from "node:test";

import { parse } from "yaml";

import { sqlite } from "../src/lib/db";
import {
  buildMihomoConfig,
  createMihomoController,
  getMihomoSettings,
  getMihomoSettingsView,
  saveMihomoSettings,
  validateSubscriptionUrl,
} from "../src/lib/mihomo";

process.env.ENCRYPTION_KEY = "44".repeat(32);

test("validates subscription URLs and builds structured managed and direct configs", () => {
  assert.equal(
    validateSubscriptionUrl(" https://subscription.example/path?token=secret "),
    "https://subscription.example/path?token=secret",
  );
  for (const value of ["", "ftp://example.com/sub", "https://user:pass@example.com/sub", "not-url"]) {
    assert.throws(() => validateSubscriptionUrl(value), /订阅链接/);
  }

  const managed = parse(buildMihomoConfig({
    enabled: true,
    subscriptionUrl: "https://subscription.example/path?token=secret",
    maxRetries: 1,
  }, { controllerSecret: "controller-secret" }));
  assert.equal(managed["proxy-providers"].subscription.url, "https://subscription.example/path?token=secret");
  assert.deepEqual(managed["proxy-groups"][0].use, ["subscription"]);
  assert.equal(managed.secret, "controller-secret");

  const direct = parse(buildMihomoConfig({ enabled: false, subscriptionUrl: null, maxRetries: 1 }));
  assert.deepEqual(direct["proxy-groups"][0].proxies, ["DIRECT"]);
});

test("stores the subscription encrypted and exposes only a masked view", () => {
  const subscriptionUrl = "https://subscription.example/private/path?token=query-secret";
  saveMihomoSettings({ enabled: true, subscriptionUrl, maxRetries: 2 });
  const settings = getMihomoSettings();
  assert.deepEqual(settings, { enabled: true, subscriptionUrl, maxRetries: 2 });
  const row = sqlite.prepare(
    "select value from system_settings where key='mihomo_subscription_url'",
  ).get() as { value: string };
  assert.doesNotMatch(row.value, /subscription\.example|query-secret|private/);
  const view = getMihomoSettingsView(settings);
  assert.equal(view.configured, true);
  assert.doesNotMatch(JSON.stringify(view), /query-secret|\/private\/path/);
});

test("controller lists provider metadata and rotates to the next healthy node", async () => {
  const selected: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/proxies/ANYROUTER" && init?.method === "PUT") {
      selected.push(JSON.parse(String(init.body)).name);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/proxies/ANYROUTER") {
      return Response.json({ now: "node-a", all: ["node-a", "dead-node", "node-b"] });
    }
    if (url.pathname === "/providers/proxies/subscription") {
      return Response.json({
        proxies: [
          { name: "node-a", type: "ss", alive: true, history: [{ delay: 120 }] },
          { name: "dead-node", type: "vmess", alive: false },
          { name: "node-b", type: "trojan", alive: true, history: [{ delay: 80 }] },
        ],
      });
    }
    if (url.pathname === "/group/ANYROUTER/delay") {
      return Response.json({ "node-a": 125, "dead-node": 0, "node-b": 85 });
    }
    return new Response(null, { status: 404 });
  };
  const controller = createMihomoController({ baseUrl: "http://mihomo.test", fetchImpl });
  assert.deepEqual(await controller.currentNode(), {
    name: "node-a",
    type: "ss",
    alive: true,
    delayMs: 120,
  });
  assert.deepEqual(await controller.testNodes(), [
    { name: "node-a", type: "ss", alive: true, delayMs: 125 },
    { name: "dead-node", type: "vmess", alive: false, delayMs: null },
    { name: "node-b", type: "trojan", alive: true, delayMs: 85 },
  ]);
  assert.deepEqual(await controller.selectNextNode(), {
    name: "node-b",
    type: "trojan",
    alive: true,
    delayMs: 80,
  });
  assert.deepEqual(selected, ["node-b"]);
});

test("runtime status exposes node health without subscription settings", async () => {
  const runtime = await import("../src/lib/mihomo").then(({ getMihomoRuntimeStatus }) =>
    getMihomoRuntimeStatus());
  assert.equal(Array.isArray(runtime.nodes), true);
});

test("runtime database initialization creates attempt audit columns and indexes", () => {
  const attemptColumns = sqlite.prepare("pragma table_info(checkin_attempts)").all() as Array<{ name: string }>;
  const logColumns = sqlite.prepare("pragma table_info(checkin_logs)").all() as Array<{ name: string }>;
  const indexes = sqlite.prepare(
    "select name from sqlite_master where type='index' and name like 'idx_checkin_attempts_%'",
  ).all() as Array<{ name: string }>;
  assert.equal(attemptColumns.some((column) => column.name === "node_name"), true);
  assert.equal(attemptColumns.some((column) => column.name === "outbound_ip"), true);
  assert.equal(logColumns.some((column) => column.name === "attempt_count"), true);
  assert.equal(indexes.length, 3);
});
