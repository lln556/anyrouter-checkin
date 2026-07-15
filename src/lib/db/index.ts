import fs from "node:fs";
import path from "node:path";

import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import * as schema from "./schema";

const databasePath = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "anyrouter.db");
const globalForDb = globalThis as unknown as {
  sqlite?: BetterSqlite3.Database;
};

function openDatabase() {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const sqlite = new BetterSqlite3(databasePath);
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  return sqlite;
}

export const sqlite = globalForDb.sqlite ?? openDatabase();

if (process.env.NODE_ENV !== "production") {
  globalForDb.sqlite = sqlite;
}

export const db = drizzle(sqlite, { schema });

type TableInfoRow = { name: string; notnull: number };

function getTableColumns(tableName: string) {
  return sqlite.prepare(`PRAGMA table_info(${tableName})`).all() as TableInfoRow[];
}

function rebuildAccountsTable(selectSql: string) {
  sqlite.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN;
    CREATE TABLE accounts_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO accounts_new (
      id, user_id, anyrouter_username, session_cookie, api_user, session_refreshed_at,
      balance, used_quota, last_checkin_at, last_checkin_status, is_active, extra_data, created_at, updated_at
    )
    ${selectSql};
    DROP TABLE accounts;
    ALTER TABLE accounts_new RENAME TO accounts;
    CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON accounts(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_user_username
      ON accounts(user_id, anyrouter_username);
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
}

function migrateAccountsTable() {
  const columns = getTableColumns("accounts");
  if (columns.length === 0) return;

  const names = new Set(columns.map((column) => column.name));
  const hasPassword = names.has("anyrouter_password");
  const hasApiUser = names.has("api_user");
  const hasUsedQuota = names.has("used_quota");
  const sessionColumn = columns.find((column) => column.name === "session_cookie");
  const sessionIsOptional = Boolean(sessionColumn && sessionColumn.notnull === 0);

  if (!hasPassword && !sessionIsOptional && hasApiUser && hasUsedQuota) return;

  const apiUserExpr = hasApiUser
    ? "COALESCE(NULLIF(api_user, ''), '0')"
    : "'0'";
  const usedQuotaExpr = hasUsedQuota ? "used_quota" : "NULL";

  rebuildAccountsTable(`
    SELECT
      id,
      user_id,
      anyrouter_username,
      COALESCE(NULLIF(session_cookie, ''), 'session=missing'),
      ${apiUserExpr},
      session_refreshed_at,
      balance,
      ${usedQuotaExpr},
      last_checkin_at,
      last_checkin_status,
      is_active,
      extra_data,
      created_at,
      updated_at
    FROM accounts
  `);
}

function ensureColumn(tableName: string, columnName: string, definition: string) {
  const columns = getTableColumns(tableName);
  if (columns.length === 0) return;
  if (!columns.some((column) => column.name === columnName)) {
    sqlite.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

export function initializeDatabase() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      approval_status TEXT NOT NULL DEFAULT 'approved',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS checkin_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      success INTEGER NOT NULL,
      message TEXT,
      balance REAL,
      used_quota REAL,
      income REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      webhook_url TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON accounts(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_user_username
      ON accounts(user_id, anyrouter_username);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_account ON checkin_logs(account_id);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_user ON checkin_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_date ON checkin_logs(created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_settings_user
      ON notification_settings(user_id);
  `);

  ensureColumn("users", "approval_status", "TEXT NOT NULL DEFAULT 'approved'");
  ensureColumn("accounts", "used_quota", "REAL");
  ensureColumn("checkin_logs", "used_quota", "REAL");
  ensureColumn("checkin_logs", "income", "REAL");
  migrateAccountsTable();
}

initializeDatabase();
