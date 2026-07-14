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

export function initializeDatabase() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      anyrouter_username TEXT NOT NULL,
      anyrouter_password TEXT NOT NULL,
      session_cookie TEXT,
      session_refreshed_at TEXT,
      balance REAL,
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
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON accounts(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_user_username
      ON accounts(user_id, anyrouter_username);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_account ON checkin_logs(account_id);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_user ON checkin_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_checkin_logs_date ON checkin_logs(created_at);
  `);
}

initializeDatabase();
