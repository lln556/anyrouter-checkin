import fs from "node:fs";
import path from "node:path";

import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import { normalizeUtcTimestamp, now } from "../utils";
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
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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

const TIMESTAMP_MIGRATION_KEY = "timestamp_format_v2";
const LAST_CHECKIN_REPAIR_KEY = "timestamp_format_v3";

function migrateLegacyTimestamps() {
  const migrated = sqlite
    .prepare("SELECT value FROM system_settings WHERE key = ?")
    .get(TIMESTAMP_MIGRATION_KEY) as { value: string } | undefined;
  if (migrated) return;

  const migrate = sqlite.transaction(() => {
    for (const [table, column] of [
      ["users", "created_at"],
      ["accounts", "created_at"],
      ["checkin_logs", "created_at"],
      ["notification_settings", "created_at"],
    ] as const) {
      const rows = sqlite
        .prepare(`SELECT rowid AS id, ${column} AS value FROM ${table}`)
        .all() as Array<{ id: number; value: string }>;
      const update = sqlite.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
      for (const row of rows) {
        const normalized = normalizeUtcTimestamp(row.value);
        if (normalized && normalized !== row.value) update.run(normalized, row.id);
      }
    }

    const checkinRows = sqlite
      .prepare("SELECT id, last_checkin_at AS value FROM accounts WHERE last_checkin_at IS NOT NULL")
      .all() as Array<{ id: number; value: string }>;
    const updateCheckin = sqlite.prepare("UPDATE accounts SET last_checkin_at = ? WHERE id = ?");
    for (const row of checkinRows) {
      const normalized = normalizeUtcTimestamp(row.value);
      if (normalized && normalized !== row.value) updateCheckin.run(normalized, row.id);
    }

    sqlite.prepare(
      "INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)",
    ).run(TIMESTAMP_MIGRATION_KEY, "utc-last-checkin", now());
  });
  migrate();
}

function repairV2LastCheckinTimestamps() {
  const repaired = sqlite
    .prepare("SELECT value FROM system_settings WHERE key = ?")
    .get(LAST_CHECKIN_REPAIR_KEY) as { value: string } | undefined;
  if (repaired) return;
  const migration = sqlite
    .prepare("SELECT value FROM system_settings WHERE key = ?")
    .get(TIMESTAMP_MIGRATION_KEY) as { value: string } | undefined;

  const repair = sqlite.transaction(() => {
    if (migration?.value === "complete") {
      const rows = sqlite
        .prepare("SELECT id, last_checkin_at AS value FROM accounts WHERE last_checkin_at IS NOT NULL")
        .all() as Array<{ id: number; value: string }>;
      const update = sqlite.prepare("UPDATE accounts SET last_checkin_at = ? WHERE id = ?");
      for (const row of rows) {
        const parsed = new Date(row.value);
        if (!Number.isNaN(parsed.getTime())) {
          update.run(new Date(parsed.getTime() + 8 * 60 * 60 * 1000).toISOString(), row.id);
        }
      }
    }
    sqlite.prepare(
      "INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)",
    ).run(LAST_CHECKIN_REPAIR_KEY, "complete", now());
  });
  repair();
}

export function initializeDatabase() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      approval_status TEXT NOT NULL DEFAULT 'approved',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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
      operation_id TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 1,
      proxy_node TEXT,
      proxy_ip TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS checkin_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_id TEXT NOT NULL,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      attempt_number INTEGER NOT NULL,
      node_name TEXT,
      node_type TEXT,
      outbound_ip TEXT,
      success INTEGER NOT NULL,
      status_code INTEGER,
      message TEXT,
      duration_ms INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS notification_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      webhook_url TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON accounts(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_user_username
      ON accounts(user_id, anyrouter_username);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_account ON checkin_logs(account_id);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_user ON checkin_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_date ON checkin_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_account_date
      ON checkin_logs(account_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_user_date
      ON checkin_logs(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_checkin_attempts_operation
      ON checkin_attempts(operation_id);
    CREATE INDEX IF NOT EXISTS idx_checkin_attempts_account_date
      ON checkin_attempts(account_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_checkin_attempts_user_date
      ON checkin_attempts(user_id, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_settings_user
      ON notification_settings(user_id);
  `);

  ensureColumn("users", "approval_status", "TEXT NOT NULL DEFAULT 'approved'");
  ensureColumn("accounts", "used_quota", "REAL");
  ensureColumn("checkin_logs", "used_quota", "REAL");
  ensureColumn("checkin_logs", "income", "REAL");
  ensureColumn("checkin_logs", "operation_id", "TEXT");
  ensureColumn("checkin_logs", "attempt_count", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn("checkin_logs", "proxy_node", "TEXT");
  ensureColumn("checkin_logs", "proxy_ip", "TEXT");
  migrateAccountsTable();
  migrateLegacyTimestamps();
  repairV2LastCheckinTimestamps();
}

initializeDatabase();
