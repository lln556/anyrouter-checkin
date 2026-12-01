import assert from "node:assert/strict";
import test from "node:test";

import {
  isRetryableCheckinFailure,
  isRiskControlFailure,
  runCheckinWithRetry,
} from "../src/lib/checkin-retry";

test("risk-control detection only matches explicit block responses", () => {
  assert.equal(isRiskControlFailure(403, "Forbidden"), true);
  assert.equal(isRiskControlFailure(403, "Forbidden", "risk_control"), true);
  assert.equal(isRiskControlFailure(200, "http_ratelimit"), true);
  assert.equal(isRiskControlFailure(401, "Invalid access token"), false);
  assert.equal(isRiskControlFailure(403, "Any message", "scope"), false);
  assert.equal(isRiskControlFailure(403, "Any message", "auth"), false);
  assert.equal(isRiskControlFailure(403, "Any message", "turnstile"), false);
  assert.equal(isRiskControlFailure(0, "network timeout"), false);
});

test("retry detection includes recognized transient transport errors", () => {
  assert.equal(
    isRetryableCheckinFailure(
      null,
      "page.goto: net::ERR_CONNECTION_CLOSED at https://anyrouter.top/",
    ),
    true,
  );
  assert.equal(isRetryableCheckinFailure(502, "Check-in returned HTTP 502"), true);
  assert.equal(isRetryableCheckinFailure(503, "Service Unavailable"), true);
  assert.equal(isRetryableCheckinFailure(504, "Gateway Timeout"), true);
  assert.equal(isRetryableCheckinFailure(500, "Internal Server Error"), false);
  assert.equal(isRetryableCheckinFailure(401, "Invalid access token", "auth"), false);
  assert.equal(isRetryableCheckinFailure(403, "Forbidden", "scope"), false);
  assert.equal(isRetryableCheckinFailure(403, "User banned", "auth"), false);
  assert.equal(isRetryableCheckinFailure(400, "Turnstile token is empty", "turnstile"), false);
  assert.equal(isRetryableCheckinFailure(200, "Check-in feature is not enabled", "disabled"), false);
  assert.equal(isRetryableCheckinFailure(200, "签到次数已用完"), false);
});

test("retries a 403 on the next node and records both attempts", async () => {
  const nodes = ["node-a", "node-b"];
  let nodeIndex = 0;
  let runs = 0;
  const recorded: Array<{ attemptNumber: number; nodeName: string | null; success: boolean }> = [];
  const result = await runCheckinWithRetry({
    maxRetries: 1,
    getMetadata: async () => ({ nodeName: nodes[nodeIndex]!, nodeType: "ss" }),
    attempt: async () => {
      runs += 1;
      return runs === 1
        ? { value: "blocked", success: false, statusCode: 403, message: "Forbidden", outboundIp: "1.1.1.1" }
        : { value: "ok", success: true, statusCode: 200, message: "签到成功", outboundIp: "2.2.2.2" };
    },
    switchNode: async () => { nodeIndex += 1; },
    recordAttempt: (attempt) => { recorded.push(attempt); },
    wait: async () => undefined,
  });

  assert.equal(result.outcome.value, "ok");
  assert.equal(result.attempts.length, 2);
  assert.deepEqual(recorded.map(({ attemptNumber, nodeName, success }) => ({ attemptNumber, nodeName, success })), [
    { attemptNumber: 1, nodeName: "node-a", success: false },
    { attemptNumber: 2, nodeName: "node-b", success: true },
  ]);
});

test("switches nodes after a transient connection closure", async () => {
  let nodeIndex = 0;
  const nodes = ["node-a", "node-b"];
  const result = await runCheckinWithRetry({
    maxRetries: 1,
    getMetadata: async () => ({ nodeName: nodes[nodeIndex]!, nodeType: "ss" }),
    attempt: async (attemptNumber) => attemptNumber === 1
      ? {
          value: "connection closed",
          success: false,
          statusCode: null,
          message: "page.goto: net::ERR_CONNECTION_CLOSED at https://anyrouter.top/",
          outboundIp: null,
        }
      : {
          value: "ok",
          success: true,
          statusCode: 200,
          message: "签到成功",
          outboundIp: "2.2.2.2",
        },
    switchNode: async () => { nodeIndex += 1; },
    recordAttempt: () => undefined,
    wait: async () => undefined,
  });

  assert.equal(result.outcome.value, "ok");
  assert.deepEqual(result.attempts.map(({ attemptNumber, nodeName }) => ({ attemptNumber, nodeName })), [
    { attemptNumber: 1, nodeName: "node-a" },
    { attemptNumber: 2, nodeName: "node-b" },
  ]);
});

test("switches nodes after a transient gateway failure", async () => {
  let nodeIndex = 0;
  const nodes = ["node-a", "node-b"];
  const result = await runCheckinWithRetry({
    maxRetries: 1,
    getMetadata: async () => ({ nodeName: nodes[nodeIndex]!, nodeType: "ss" }),
    attempt: async (attemptNumber) => attemptNumber === 1
      ? {
          value: "bad gateway",
          success: false,
          statusCode: 502,
          message: "Check-in returned HTTP 502",
          outboundIp: "1.1.1.1",
        }
      : {
          value: "ok",
          success: true,
          statusCode: 200,
          message: "签到成功",
          outboundIp: "2.2.2.2",
        },
    switchNode: async () => { nodeIndex += 1; },
    recordAttempt: () => undefined,
    wait: async () => undefined,
  });

  assert.equal(result.outcome.value, "ok");
  assert.deepEqual(result.attempts.map(({ attemptNumber, nodeName }) => ({ attemptNumber, nodeName })), [
    { attemptNumber: 1, nodeName: "node-a" },
    { attemptNumber: 2, nodeName: "node-b" },
  ]);
});

test("does not rotate for authentication or PAT scope failures", async () => {
  let switches = 0;
  const authResult = await runCheckinWithRetry({
    maxRetries: 3,
    getMetadata: async () => ({ nodeName: "node-a", nodeType: "ss" }),
    attempt: async () => ({
      value: "expired",
      success: false,
      statusCode: 401,
      message: "Invalid access token",
      outboundIp: null,
    }),
    switchNode: async () => { switches += 1; },
    recordAttempt: () => undefined,
    wait: async () => undefined,
  });
  assert.equal(authResult.attempts.length, 1);
  assert.equal(switches, 0);

  const scopeResult = await runCheckinWithRetry({
    maxRetries: 3,
    getMetadata: async () => ({ nodeName: "node-a", nodeType: "ss" }),
    attempt: async () => ({
      value: "scope-denied",
      success: false,
      statusCode: 403,
      message: "Access token lacks the required permission: wallet:write",
      failureKind: "scope",
      outboundIp: null,
    }),
    switchNode: async () => { switches += 1; },
    recordAttempt: () => undefined,
    wait: async () => undefined,
  });
  assert.equal(scopeResult.attempts.length, 1);
  assert.equal(switches, 0);
});

test("stops after the configured number of retries", async () => {
  let switches = 0;
  const result = await runCheckinWithRetry({
    maxRetries: 2,
    getMetadata: async () => ({ nodeName: `node-${switches}`, nodeType: "ss" }),
    attempt: async () => ({
      value: "blocked",
      success: false,
      statusCode: 403,
      message: "403 Forbidden",
      outboundIp: null,
    }),
    switchNode: async () => { switches += 1; },
    recordAttempt: () => undefined,
    wait: async () => undefined,
  });
  assert.equal(result.attempts.length, 3);
  assert.equal(switches, 2);
});
