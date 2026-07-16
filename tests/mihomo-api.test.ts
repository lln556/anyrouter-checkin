import assert from "node:assert/strict";
import test from "node:test";

import type { AuthUser } from "../src/lib/auth";
import { createMihomoHandlers } from "../src/lib/mihomo-handlers";
import type { MihomoSettings } from "../src/lib/mihomo";

const admin: AuthUser = { userId: 1, username: "admin", role: "admin" };
const member: AuthUser = { userId: 2, username: "member", role: "user" };
const secretUrl = "https://subscription.example/private/path?token=top-secret";

function request(method: string, body?: unknown) {
  return new Request("http://localhost/api/admin/settings/mihomo", {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
}

function fixture(user: AuthUser | null = admin) {
  let settings: MihomoSettings = {
    enabled: true,
    subscriptionUrl: secretUrl,
    maxRetries: 1,
  };
  let refreshes = 0;
  let browserCloses = 0;
  let currentNode = "node-a";
  const selectedNodes: string[] = [];
  let speedTests = 0;
  const nodes = [
    { name: "node-a", type: "ss", alive: true, delayMs: 180 },
    { name: "node-b", type: "trojan", alive: true, delayMs: 90 },
    { name: "node-dead", type: "vmess", alive: false, delayMs: null },
  ];
  const applied: MihomoSettings[] = [];
  const handlers = createMihomoHandlers({
    authenticate: async () => user,
    getSettings: () => settings,
    applySettings: (next) => {
      settings = next;
      applied.push(next);
    },
    getRuntimeStatus: async () => ({
      available: true,
      currentNode,
      currentNodeType: currentNode === "node-a" ? "ss" : "trojan",
      nodeCount: 3,
      nodes,
      error: null,
    }),
    getView: (value) => ({
      enabled: value.enabled,
      configured: Boolean(value.subscriptionUrl),
      maskedSubscriptionUrl: value.subscriptionUrl ? "https://subscription.example/***?token=***" : null,
      maxRetries: value.maxRetries,
    }),
    refresh: () => {
      refreshes += 1;
    },
    testNodes: () => {
      speedTests += 1;
      return nodes;
    },
    selectNode: (nodeName) => {
      currentNode = nodeName;
      selectedNodes.push(nodeName);
    },
    closeBrowser: () => {
      browserCloses += 1;
    },
  });
  return {
    handlers,
    applied,
    refreshes: () => refreshes,
    browserCloses: () => browserCloses,
    selectedNodes,
    speedTests: () => speedTests,
  };
}

test("Mihomo settings API is administrator-only", async () => {
  for (const user of [null, member]) {
    const { handlers } = fixture(user);
    const expected = user ? 403 : 401;
    assert.equal((await handlers.GET(request("GET"))).status, expected);
    assert.equal((await handlers.PUT(request("PUT", {
      enabled: false,
      maxRetries: 0,
    }))).status, expected);
    assert.equal((await handlers.refresh(request("POST"))).status, expected);
    assert.equal((await handlers.selectNode(request("POST", { nodeName: "node-b" }))).status, expected);
    assert.equal((await handlers.speedTest(request("POST", { autoSelect: true }))).status, expected);
  }
});

test("manual node switching accepts only listed healthy nodes", async () => {
  const state = fixture();
  const switched = await state.handlers.selectNode(request("POST", { nodeName: "node-b" }));
  assert.equal(switched.status, 200);
  assert.deepEqual(state.selectedNodes, ["node-b"]);
  assert.equal((await switched.json()).runtime.currentNode, "node-b");

  assert.equal((await state.handlers.selectNode(request("POST", { nodeName: "missing" }))).status, 400);
  assert.equal((await state.handlers.selectNode(request("POST", { nodeName: "node-dead" }))).status, 400);
  assert.equal((await state.handlers.selectNode(request("POST", { nodeName: "" }))).status, 400);
  assert.deepEqual(state.selectedNodes, ["node-b"]);
});

test("speed test reports reachable nodes and auto-selects the lowest latency", async () => {
  const state = fixture();
  const measured = await state.handlers.speedTest(request("POST", { autoSelect: false }));
  assert.equal(measured.status, 200);
  const measuredBody = await measured.json();
  assert.equal(measuredBody.speedTest.bestNode, "node-b");
  assert.equal(measuredBody.speedTest.selected, false);
  assert.deepEqual(state.selectedNodes, []);

  const selected = await state.handlers.speedTest(request("POST", { autoSelect: true }));
  assert.equal(selected.status, 200);
  const selectedBody = await selected.json();
  assert.equal(selectedBody.runtime.currentNode, "node-b");
  assert.equal(selectedBody.speedTest.selected, true);
  assert.deepEqual(state.selectedNodes, ["node-b"]);
  assert.equal(state.speedTests(), 2);
});

test("settings responses never expose the subscription secret", async () => {
  const { handlers } = fixture();
  const response = await handlers.GET(request("GET"));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.setting.configured, true);
  assert.equal(body.runtime.currentNode, "node-a");
  assert.doesNotMatch(JSON.stringify(body), /top-secret|\/private\/path/);
});

test("updating retry settings preserves an omitted subscription URL", async () => {
  const state = fixture();
  const response = await state.handlers.PUT(request("PUT", {
    enabled: true,
    maxRetries: 3,
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(state.applied, [{
    enabled: true,
    subscriptionUrl: secretUrl,
    maxRetries: 3,
  }]);
  assert.equal(state.browserCloses(), 1);
  assert.doesNotMatch(JSON.stringify(await response.json()), /top-secret/);
});

test("refresh requires an enabled subscription and closes the shared browser", async () => {
  const state = fixture();
  const response = await state.handlers.refresh(request("POST"));

  assert.equal(response.status, 200);
  assert.equal(state.refreshes(), 1);
  assert.equal(state.browserCloses(), 1);

  await state.handlers.PUT(request("PUT", {
    enabled: false,
    clearSubscription: true,
    maxRetries: 1,
  }));
  const disabled = await state.handlers.refresh(request("POST"));
  assert.equal(disabled.status, 400);
  assert.equal(state.refreshes(), 1);
});

test("update rejects malformed payloads before applying settings", async () => {
  const state = fixture();
  for (const body of [
    { enabled: true, maxRetries: 6 },
    { enabled: "true", maxRetries: 1 },
    { enabled: true, maxRetries: 1, unexpected: true },
  ]) {
    const response = await state.handlers.PUT(request("PUT", body));
    assert.equal(response.status, 400);
  }
  assert.deepEqual(state.applied, []);
});
