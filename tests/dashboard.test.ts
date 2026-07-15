import assert from "node:assert/strict";
import test from "node:test";

import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import { getDashboardSnapshot } from "../src/lib/dashboard";
import * as schema from "../src/lib/db/schema";

test("dashboard statistics use all daily logs and count successful accounts once", () => {
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.exec(`
    CREATE TABLE accounts (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL,
      anyrouter_username TEXT NOT NULL,
      session_cookie TEXT NOT NULL,
      api_user TEXT NOT NULL,
      session_refreshed_at TEXT,
      balance REAL,
      used_quota REAL,
      last_checkin_at TEXT,
      last_checkin_status TEXT,
      is_active INTEGER NOT NULL,
      extra_data TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE checkin_logs (
      id INTEGER PRIMARY KEY,
      account_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      success INTEGER NOT NULL,
      message TEXT,
      balance REAL,
      used_quota REAL,
      income REAL,
      created_at TEXT NOT NULL
    );
    INSERT INTO accounts VALUES
      (1, 7, 'alpha', 'secret', '1', NULL, 10, 3, NULL, NULL, 1, NULL, '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z'),
      (2, 7, 'beta', 'secret', '2', NULL, 20, 4, NULL, NULL, 1, NULL, '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z'),
      (3, 7, 'paused', 'secret', '3', NULL, 30, 5, NULL, NULL, 0, NULL, '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z');
    INSERT INTO checkin_logs VALUES
      (1, 1, 7, 1, 'ok', 10, 3, 5, '2026-07-15T00:01:00.000Z'),
      (2, 1, 7, 1, 'already', 10, 3, 0, '2026-07-15T00:02:00.000Z'),
      (3, 2, 7, 1, 'ok', 20, 4, 5, '2026-07-15T00:03:00.000Z'),
      (4, 3, 7, 0, 'failed', 30, 5, NULL, '2026-07-15T00:04:00.000Z'),
      (5, 3, 7, 0, 'failed', 30, 5, NULL, '2026-07-15T00:05:00.000Z'),
      (6, 3, 7, 0, 'failed', 30, 5, NULL, '2026-07-15T00:06:00.000Z'),
      (7, 3, 7, 0, 'failed', 30, 5, NULL, '2026-07-15T00:07:00.000Z'),
      (8, 3, 7, 0, 'failed', 30, 5, NULL, '2026-07-15T00:08:00.000Z'),
      (9, 3, 7, 0, 'failed', 30, 5, NULL, '2026-07-15T00:09:00.000Z'),
      (10, 3, 7, 0, 'failed', 30, 5, NULL, '2026-07-15T00:10:00.000Z'),
      (11, 3, 7, 0, 'failed', 30, 5, NULL, '2026-07-15T00:11:00.000Z'),
      (12, 3, 7, 0, 'failed', 30, 5, NULL, '2026-07-15T00:12:00.000Z'),
      (13, 1, 7, 1, 'yesterday', 5, 1, 2, '2026-07-14T00:00:00.000Z');
  `);
  const database = drizzle(sqlite, { schema });

  try {
    const snapshot = getDashboardSnapshot(
      7,
      database,
      () => new Date("2026-07-15T04:00:00.000Z"),
    );
    assert.deepEqual(snapshot.stats, {
      activeAccounts: 2,
      todaySuccesses: 2,
      totalBalance: 60,
      totalIncome: 12,
      totalUsedQuota: 12,
    });
    assert.equal(snapshot.todayRan, true);
    assert.equal(snapshot.recentLogs.length, 10);
    assert.equal(snapshot.recentLogs[0]?.id, 12);
  } finally {
    sqlite.close();
  }
});
