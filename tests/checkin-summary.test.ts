import assert from "node:assert/strict";
import test from "node:test";

import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import { getAccountCheckinSummaries } from "../src/lib/checkin-summary";
import * as schema from "../src/lib/db/schema";

function fixture() {
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.exec(`
    CREATE TABLE checkin_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      success INTEGER NOT NULL,
      message TEXT,
      balance REAL,
      used_quota REAL,
      income REAL,
      created_at TEXT NOT NULL
    );
  `);
  return { sqlite, database: drizzle(sqlite, { schema }) };
}

const clock = () => new Date("2026-07-15T04:00:00.000Z");

test("summarizes today's check-in income without deriving it from balance changes", () => {
  const { sqlite, database } = fixture();
  try {
    sqlite.exec(`
      INSERT INTO checkin_logs (account_id, user_id, success, message, balance, used_quota, income, created_at) VALUES
        (1, 1, 1, 'ok', 12.5, 4, 5, '2026-07-15T01:00:00.000Z');
    `);

    const summary = getAccountCheckinSummaries(
      [{ id: 1, extraData: JSON.stringify({ initialBalance: 10 }) }],
      database,
      clock,
    ).get(1);

    assert.equal(summary?.todayCheckinStatus, "success");
    assert.equal(summary?.todayCheckinAt, "2026-07-15T01:00:00.000Z");
    assert.equal(summary?.todayCheckinIncome, 5);
    assert.equal(summary?.totalCheckinIncome, 5);
    assert.equal(summary?.checkinCalendar.at(-1)?.status, "success");
  } finally {
    sqlite.close();
  }
});

test("keeps today's success income when a later same-day failure exists", () => {
  const { sqlite, database } = fixture();
  try {
    sqlite.exec(`
      INSERT INTO checkin_logs (account_id, user_id, success, message, balance, used_quota, income, created_at) VALUES
        (2, 1, 1, 'yesterday', 8, 2, 5, '2026-07-14T01:00:00.000Z'),
        (2, 1, 1, 'ok', 11.25, 3, 5, '2026-07-15T01:00:00.000Z'),
        (2, 1, 0, 'blocked', 11.25, 3, NULL, '2026-07-15T02:00:00.000Z');
    `);

    const summary = getAccountCheckinSummaries([2], database, clock).get(2);

    assert.equal(summary?.todayCheckinStatus, "success");
    assert.equal(summary?.todayCheckinAt, "2026-07-15T01:00:00.000Z");
    assert.equal(summary?.todayCheckinMessage, "ok");
    assert.equal(summary?.todayCheckinIncome, 5);
    assert.equal(summary?.totalCheckinIncome, 10);
    assert.deepEqual(
      summary?.checkinCalendar.find((day) => day.date === "2026-07-15"),
      { date: "2026-07-15", status: "success", income: 5 },
    );
  } finally {
    sqlite.close();
  }
});

test("treats legacy SQLite log timestamps as UTC and preserves zero income", () => {
  const { sqlite, database } = fixture();
  try {
    sqlite.exec(`
      INSERT INTO checkin_logs (account_id, user_id, success, message, balance, used_quota, income, created_at) VALUES
        (3, 1, 1, 'midnight check-in', 10, 2, 0, '2026-07-14 16:05:00');
    `);

    const summary = getAccountCheckinSummaries([3], database, clock).get(3);

    assert.equal(summary?.todayCheckinAt, "2026-07-14T16:05:00.000Z");
    assert.equal(summary?.todayCheckinIncome, 0);
    assert.deepEqual(summary?.checkinCalendar, [
      { date: "2026-07-15", status: "success", income: 0 },
    ]);
  } finally {
    sqlite.close();
  }
});
