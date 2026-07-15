import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";

import { createCheckinHandlers } from "../src/lib/checkin-handlers";
import type { AuthUser } from "../src/lib/auth";
import type { CheckinServiceResult } from "../src/lib/checkin-service";
import type { Account } from "../src/lib/db/schema";

const user: AuthUser = { userId: 7, username: "route-user", role: "user" };
const account = { id: 12, userId: user.userId } as Account;
const success: CheckinServiceResult = {
  accountId: 12,
  username: "alpha",
  success: true,
  message: "ok",
  balance: 10,
  usedQuota: 2,
  income: 5,
};
const failure: CheckinServiceResult = { ...success, success: false, message: "expired" };
const delivery = { success: true, provider: "generic" as const, status: 204, error: null };

function request() {
  return new NextRequest("http://localhost/api/checkin", { method: "POST" });
}

function fixture(overrides: Partial<Parameters<typeof createCheckinHandlers>[0]> = {}) {
  return createCheckinHandlers({
    authenticate: async () => user,
    getOwned: async () => account,
    runSingle: async () => ({ result: success, notification: delivery }),
    runBatch: async () => ({ results: [success], notification: delivery }),
    ...overrides,
  });
}

test("both check-in handlers reject unauthenticated requests without running check-in", async () => {
  let runs = 0;
  const handlers = fixture({
    authenticate: async () => null,
    runSingle: async () => { runs += 1; return { result: success, notification: delivery }; },
    runBatch: async () => { runs += 1; return { results: [success], notification: delivery }; },
  });

  assert.equal((await handlers.batchPOST(request())).status, 401);
  assert.equal((await handlers.singlePOST(request(), { params: { id: "12" } })).status, 401);
  assert.equal(runs, 0);
});

test("single handler validates IDs and ownership before running check-in", async () => {
  let runs = 0;
  const invalid = fixture({ runSingle: async () => { runs += 1; return { result: success, notification: delivery }; } });
  assert.equal((await invalid.singlePOST(request(), { params: { id: "invalid" } })).status, 400);

  const missing = fixture({
    getOwned: async () => undefined,
    runSingle: async () => { runs += 1; return { result: success, notification: delivery }; },
  });
  assert.equal((await missing.singlePOST(request(), { params: { id: "12" } })).status, 404);
  assert.equal(runs, 0);
});

test("batch handler returns summary and owner notification", async () => {
  const handlers = fixture({
    runBatch: async (userId) => {
      assert.equal(userId, user.userId);
      return { results: [success, failure], notification: delivery };
    },
  });

  const response = await handlers.batchPOST(request());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    results: [success, failure],
    notification: delivery,
    summary: { total: 2, succeeded: 1, failed: 1 },
  });
});

test("single handler returns success and notification with status 200", async () => {
  const response = await fixture().singlePOST(request(), { params: { id: "12" } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { result: success, notification: delivery });
});

test("single handler preserves a notified failure result and returns status 422", async () => {
  let ran = false;
  const handlers = fixture({
    runSingle: async () => {
      ran = true;
      return { result: failure, notification: { ...delivery, success: false, status: 503 } };
    },
  });

  const response = await handlers.singlePOST(request(), { params: { id: "12" } });
  assert.equal(ran, true);
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), {
    result: failure,
    notification: { ...delivery, success: false, status: 503 },
  });
});
