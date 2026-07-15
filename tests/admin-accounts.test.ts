import assert from "node:assert/strict";
import test from "node:test";

import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import {
  createAdminAccountsHandler,
  listPlatformAccounts,
  type PlatformAccountsResult,
  type PlatformAccountView,
} from "../src/lib/admin-accounts";
import * as schema from "../src/lib/db/schema";

const account: PlatformAccountView = {
  id: 7,
  username: "platform-user",
  ownerUsername: "owner",
  balance: 42.5,
  usedQuota: 12.5,
  isActive: true,
  lastCheckinAt: "2026-07-14T08:00:00.000Z",
  lastCheckinStatus: "success",
  todayCheckinAt: "2026-07-14T08:00:00.000Z",
  todayCheckinStatus: "success",
  todayCheckinMessage: "ok",
  todayCheckinIncome: 5,
  totalCheckinIncome: 15,
  createdAt: "2026-07-01T00:00:00.000Z",
};

function request(query = "") {
  return new Request(`http://localhost/api/admin/accounts${query}`);
}

function fixture(options: {
  user?: { userId: number; username: string; role: string } | null;
  listAccounts?: (
    pagination: { page: number; pageSize: number },
  ) => PlatformAccountsResult | Promise<PlatformAccountsResult>;
} = {}) {
  const calls: Array<{ page: number; pageSize: number }> = [];
  const listAccounts = options.listAccounts ?? ((pagination) => {
    calls.push(pagination);
    return { accounts: [account], total: 1 };
  });
  const GET = createAdminAccountsHandler({
    authenticate: async () => options.user === undefined
      ? { userId: 1, username: "admin", role: "admin" }
      : options.user,
    listAccounts,
  });
  return { GET, calls };
}

test("returns 401 without querying accounts when unauthenticated", async () => {
  let queried = false;
  const { GET } = fixture({
    user: null,
    listAccounts: () => {
      queried = true;
      throw new Error("must not run");
    },
  });

  const response = await GET(request());

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "未登录" });
  assert.equal(queried, false);
});

test("returns 403 without querying accounts for a non-admin", async () => {
  let queried = false;
  const { GET } = fixture({
    user: { userId: 2, username: "member", role: "user" },
    listAccounts: () => {
      queried = true;
      throw new Error("must not run");
    },
  });

  const response = await GET(request());

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "无权访问" });
  assert.equal(queried, false);
});

test("uses default pagination and returns the exact response shape", async () => {
  const { GET, calls } = fixture();

  const response = await GET(request());

  assert.equal(response.status, 200);
  assert.deepEqual(calls, [{ page: 1, pageSize: 20 }]);
  assert.deepEqual(await response.json(), {
    accounts: [account],
    pagination: { page: 1, pageSize: 20, total: 1 },
  });
});

test("accepts custom pagination", async () => {
  const { GET, calls } = fixture();

  const response = await GET(request("?page=3&pageSize=50"));

  assert.equal(response.status, 200);
  assert.deepEqual(calls, [{ page: 3, pageSize: 50 }]);
  assert.deepEqual((await response.json()).pagination, { page: 3, pageSize: 50, total: 1 });
});

for (const query of [
  "?page=",
  "?page=0",
  "?page=-1",
  "?page=1.5",
  "?page=NaN",
  "?page=1&page=2",
  "?pageSize=",
  "?pageSize=0",
  "?pageSize=-1",
  "?pageSize=1.5",
  "?pageSize=NaN",
  "?pageSize=101",
  "?pageSize=20&pageSize=30",
]) {
  test(`rejects invalid pagination ${query}`, async () => {
    const { GET, calls } = fixture();

    const response = await GET(request(query));

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "分页参数无效" });
    assert.deepEqual(calls, []);
  });
}

test("returns a generic 500 without leaking repository errors", async () => {
  const { GET } = fixture({
    listAccounts: () => {
      throw new Error("database password leaked");
    },
  });

  const response = await GET(request());
  const body = await response.json();

  assert.equal(response.status, 500);
  assert.deepEqual(body, { error: "账号列表获取失败" });
  assert.doesNotMatch(JSON.stringify(body), /database password leaked/);
});

test("repository joins owners, orders deterministically, paginates, and projects safe fields", async () => {
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.pragma("foreign_keys = OFF");
  sqlite.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      anyrouter_username TEXT NOT NULL,
      session_cookie TEXT NOT NULL,
      api_user TEXT NOT NULL,
      session_refreshed_at TEXT,
      balance REAL,
      used_quota REAL,
      last_checkin_at TEXT,
      last_checkin_status TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      extra_data TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE checkin_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      success INTEGER NOT NULL,
      message TEXT,
      balance REAL,
      used_quota REAL,
      income REAL,
      created_at TEXT NOT NULL
    );
  `);
  sqlite.exec(`
    INSERT INTO users (id, username, password, role, created_at, updated_at) VALUES
      (1, 'owner-a', 'owner-secret-a', 'user', '2026-01-01', '2026-01-01'),
      (2, 'owner-b', 'owner-secret-b', 'user', '2026-01-01', '2026-01-01');
    INSERT INTO accounts (
      id, user_id, anyrouter_username, session_cookie, api_user,
      session_refreshed_at, balance, last_checkin_at, last_checkin_status,
      is_active, used_quota, extra_data, created_at, updated_at
    ) VALUES
      (1, 1, 'old', 'session-old', 'api-old', 'secret-refresh', 1.5, NULL, NULL, 1, 0.5, 'secret-extra', '2026-01-01', '2026-07-14'),
      (2, 1, 'new-lower-id', 'session-two', 'api-two', NULL, 2.5, '2026-07-13', 'failed', 0, 1.5, 'private-two', '2026-07-01', '2026-07-14'),
      (3, 2, 'new-higher-id', 'session-three', 'api-three', NULL, 3.5, '2026-07-14', 'success', 1, 2.5, 'private-three', '2026-07-01', '2026-07-14'),
      (4, 999, 'orphan', 'session-orphan', 'api-orphan', NULL, 4.5, NULL, NULL, 1, 3.5, 'private-orphan', '2026-07-02', '2026-07-14');
    INSERT INTO checkin_logs (id, account_id, user_id, success, message, balance, used_quota, income, created_at) VALUES
      (1, 3, 2, 1, 'yesterday', 1.25, 1, 5, '2026-07-13T22:00:00.000Z'),
      (2, 3, 2, 0, 'expired', 2.25, 2, NULL, '2026-07-14T16:10:00.000Z'),
      (3, 3, 2, 1, 'ok', 3.50, 2.5, 5, '2026-07-14T18:10:00.000Z'),
      (4, 2, 1, 0, 'old failure', 2.50, 1.5, NULL, '2026-07-13T08:00:00.000Z');
  `);
  const database = drizzle(sqlite, { schema });

  try {
    const clock = () => new Date("2026-07-15T02:30:00.000Z");
    const firstPage = await listPlatformAccounts({ page: 1, pageSize: 2 }, database, clock);
    const secondPage = await listPlatformAccounts({ page: 2, pageSize: 2 }, database, clock);

    assert.equal(firstPage.total, 3);
    assert.equal(secondPage.total, 3);
    assert.deepEqual(firstPage.accounts.map((row) => row.id), [3, 2]);
    assert.deepEqual(secondPage.accounts.map((row) => row.id), [1]);
    assert.equal(firstPage.accounts[0]?.ownerUsername, "owner-b");
    assert.equal(firstPage.accounts[0]?.todayCheckinStatus, "success");
    assert.equal(firstPage.accounts[0]?.todayCheckinAt, "2026-07-14T18:10:00.000Z");
    assert.equal(firstPage.accounts[0]?.todayCheckinMessage, "ok");
    assert.equal(firstPage.accounts[0]?.todayCheckinIncome, 5);
    assert.equal(firstPage.accounts[0]?.totalCheckinIncome, 10);
    assert.equal(firstPage.accounts[0]?.usedQuota, 2.5);
    assert.equal(firstPage.accounts[1]?.todayCheckinStatus, null);
    assert.equal(firstPage.accounts[1]?.todayCheckinIncome, null);
    assert.deepEqual(Object.keys(firstPage.accounts[0] ?? {}).sort(), [
      "balance",
      "createdAt",
      "id",
      "isActive",
      "lastCheckinAt",
      "lastCheckinStatus",
      "ownerUsername",
      "todayCheckinAt",
      "todayCheckinIncome",
      "todayCheckinMessage",
      "todayCheckinStatus",
      "totalCheckinIncome",
      "usedQuota",
      "username",
    ]);
    assert.doesNotMatch(JSON.stringify(firstPage), /session-|api-|private-|owner-secret|secret-refresh/);
  } finally {
    sqlite.close();
  }
});
