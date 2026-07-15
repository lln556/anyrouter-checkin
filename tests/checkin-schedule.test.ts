import assert from "node:assert/strict";
import test from "node:test";

import {
  checkinScheduleToCron,
  createCheckinScheduleHandlers,
  normalizeCheckinSchedule,
  type CheckinScheduleView,
} from "../src/lib/checkin-schedule";
import type { AuthUser } from "../src/lib/auth";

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
  });
  assert.equal(checkinScheduleToCron(schedule), "0 */6 * * *");
});

test("schedule validation rejects invalid times and intervals that cannot align with a day", () => {
  for (const input of [
    { mode: "daily", time: "24:00" },
    { mode: "daily", time: "8:00" },
    { mode: "interval", intervalHours: 0 },
    { mode: "interval", intervalHours: 5 },
    { mode: "interval", intervalHours: 25 },
  ]) {
    assert.throws(() => normalizeCheckinSchedule(input), /定时任务/);
  }
});

test("schedule handlers are admin-only and reload runtime cron after saving", async () => {
  let stored: CheckinScheduleView | null = null;
  let reloads = 0;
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
    },
  });

  const initial = await handlers.GET(request("GET"));
  assert.equal(initial.status, 200);
  assert.deepEqual(await initial.json(), {
    setting: {
      mode: "daily",
      time: "00:05",
      timezone: "Asia/Shanghai",
      cronExpression: "5 0 * * *",
      source: "default",
    },
  });

  const updated = await handlers.PUT(request("PUT", { mode: "interval", intervalHours: 6 }));
  assert.equal(updated.status, 200);
  assert.equal(reloads, 1);
  assert.deepEqual(await updated.json(), {
    setting: {
      mode: "interval",
      intervalHours: 6,
      timezone: "Asia/Shanghai",
      cronExpression: "0 */6 * * *",
      source: "database",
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
