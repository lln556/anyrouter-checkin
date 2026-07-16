import assert from "node:assert/strict";
import test from "node:test";

import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import {
  createAdminCheckinAttemptsHandler,
  listCheckinAttempts,
} from "../src/lib/admin-checkin-attempts";
import * as schema from "../src/lib/db/schema";

function request(query = "") {
  return new Request(`http://localhost/api/admin/checkin-attempts${query}`);
}

test("check-in attempt API enforces admin access and pagination", async () => {
  let calls = 0;
  const listAttempts = () => {
    calls += 1;
    return { attempts: [], total: 0 };
  };
  const unauthenticated = createAdminCheckinAttemptsHandler({
    authenticate: async () => null,
    listAttempts,
  });
  const member = createAdminCheckinAttemptsHandler({
    authenticate: async () => ({ userId: 2, username: "member", role: "user" }),
    listAttempts,
  });
  assert.equal((await unauthenticated(request())).status, 401);
  assert.equal((await member(request())).status, 403);

  const admin = createAdminCheckinAttemptsHandler({
    authenticate: async () => ({ userId: 1, username: "admin", role: "admin" }),
    listAttempts,
  });
  for (const query of [
    "?page=0",
    "?pageSize=101",
    "?accountId=-1",
    "?page=1&page=2",
    "?accountId=1&accountId=2",
  ]) {
    assert.equal((await admin(request(query))).status, 400);
  }
  assert.equal(calls, 0);
});

test("attempt repository joins safe account data, filters, and orders deterministically", () => {
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL, password TEXT NOT NULL,
      role TEXT NOT NULL, approval_status TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE accounts (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      anyrouter_username TEXT NOT NULL, session_cookie TEXT NOT NULL, api_user TEXT NOT NULL,
      session_refreshed_at TEXT, balance REAL, used_quota REAL, last_checkin_at TEXT,
      last_checkin_status TEXT, is_active INTEGER NOT NULL, extra_data TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE checkin_attempts (
      id INTEGER PRIMARY KEY, operation_id TEXT NOT NULL,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      user_id INTEGER NOT NULL REFERENCES users(id), attempt_number INTEGER NOT NULL,
      node_name TEXT, node_type TEXT, outbound_ip TEXT, success INTEGER NOT NULL,
      status_code INTEGER, message TEXT, duration_ms INTEGER NOT NULL, created_at TEXT NOT NULL
    );
    INSERT INTO users VALUES
      (1, 'owner-a', 'password-secret-a', 'user', 'approved', '2026-01-01', '2026-01-01'),
      (2, 'owner-b', 'password-secret-b', 'user', 'approved', '2026-01-01', '2026-01-01');
    INSERT INTO accounts VALUES
      (10, 1, 'account-a', 'session-secret-a', 'api-secret-a', NULL, NULL, NULL, NULL, NULL, 1, 'private-a', '2026-01-01', '2026-01-01'),
      (20, 2, 'account-b', 'session-secret-b', 'api-secret-b', NULL, NULL, NULL, NULL, NULL, 1, 'private-b', '2026-01-01', '2026-01-01');
    INSERT INTO checkin_attempts VALUES
      (1, 'op-a', 10, 1, 1, 'node-a', 'ss', '1.1.1.1', 0, 403, 'blocked', 900, '2026-07-16T01:00:00.000Z'),
      (2, 'op-a', 10, 1, 2, 'node-b', 'trojan', '2.2.2.2', 1, 200, 'ok', 800, '2026-07-16T01:01:00.000Z'),
      (3, 'op-b', 20, 2, 1, 'node-c', 'vmess', '3.3.3.3', 1, 200, 'ok', 700, '2026-07-16T01:01:00.000Z');
  `);
  const database = drizzle(sqlite, { schema });

  try {
    const first = listCheckinAttempts({ page: 1, pageSize: 2 }, database);
    assert.equal(first.total, 3);
    assert.deepEqual(first.attempts.map((row) => row.id), [3, 2]);
    assert.equal(first.attempts[0]?.ownerUsername, "owner-b");
    assert.equal(first.attempts[1]?.accountName, "account-a");
    assert.equal(first.attempts[1]?.success, true);
    assert.equal(first.attempts[1]?.operationAttemptCount, 2);

    const filtered = listCheckinAttempts({ page: 1, pageSize: 20, accountId: 10 }, database);
    assert.equal(filtered.total, 2);
    assert.deepEqual(filtered.attempts.map((row) => row.attemptNumber), [2, 1]);
    assert.deepEqual(filtered.attempts.map((row) => row.operationAttemptCount), [2, 2]);
    assert.doesNotMatch(
      JSON.stringify({ first, filtered }),
      /password-secret|session-secret|api-secret|private-/,
    );
  } finally {
    sqlite.close();
  }
});
