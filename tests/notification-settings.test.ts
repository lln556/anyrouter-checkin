import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import BetterSqlite3 from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";

import * as schema from "../src/lib/db/schema";
import { notificationSettings, users } from "../src/lib/db/schema";

process.env.ENCRYPTION_KEY = "22".repeat(32);
process.env.DATABASE_PATH = ":memory:";

const repositoryModule = import("../src/lib/notification-settings");

function createTestDatabase() {
  const queries: string[] = [];
  const sqlite = new BetterSqlite3(":memory:", {
    verbose: (query) => queries.push(String(query)),
  });
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      approval_status TEXT NOT NULL DEFAULT 'approved',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE notification_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      webhook_url TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX idx_notification_settings_user
      ON notification_settings(user_id);
  `);

  const database = drizzle(sqlite, { schema });
  const user = database
    .insert(users)
    .values({ username: "notify-user", password: "hashed-password" })
    .returning({ id: users.id })
    .get();

  return { database, queries, sqlite, userId: user.id };
}

test("stores webhook URLs encrypted and decrypts them only on explicit internal access", async () => {
  const { createNotificationSettingsRepository } = await repositoryModule;
  const { database, sqlite, userId } = createTestDatabase();
  const repository = createNotificationSettingsRepository(database);
  const webhookUrl = "https://example.com/hooks/plain-secret";

  repository.upsert(userId, webhookUrl, true);

  const stored = database
    .select()
    .from(notificationSettings)
    .where(eq(notificationSettings.userId, userId))
    .get();
  assert.ok(stored);
  assert.notEqual(stored.webhookUrl, webhookUrl);
  assert.equal(stored.webhookUrl.includes("plain-secret"), false);
  assert.equal(repository.get(userId)?.webhookUrl, stored.webhookUrl);
  assert.deepEqual(repository.getDecrypted(userId), {
    url: webhookUrl,
    enabled: true,
  });

  sqlite.close();
});

test("decrypted settings use an exact webhook URL and enabled projection", async () => {
  const { createNotificationSettingsRepository } = await repositoryModule;
  const { database, queries, sqlite, userId } = createTestDatabase();
  const repository = createNotificationSettingsRepository(database);
  repository.upsert(userId, "https://example.com/hooks/projected", true);
  queries.length = 0;

  assert.deepEqual(repository.getDecrypted(userId), {
    url: "https://example.com/hooks/projected",
    enabled: true,
  });

  const select = queries.find((query) => /^select\b/i.test(query.trim())) ?? "";
  assert.match(select, /select\s+"webhook_url",\s*"enabled"/i);
  const projection = select.split(/\s+from\s+/i)[0];
  assert.doesNotMatch(projection, /"id"|"user_id"|"created_at"|"updated_at"/i);
  sqlite.close();
});

test("preserves the existing ciphertext when URL is omitted during update", async () => {
  const { createNotificationSettingsRepository } = await repositoryModule;
  const { database, queries, sqlite, userId } = createTestDatabase();
  const repository = createNotificationSettingsRepository(database);

  repository.upsert(userId, "https://example.com/hooks/original", true);
  const before = repository.get(userId);
  assert.ok(before);
  queries.length = 0;

  const updated = repository.upsert(userId, undefined, false);

  assert.equal(updated.webhookUrl, before.webhookUrl);
  assert.equal(updated.enabled, false);
  assert.equal(queries.filter((query) => /^select\b/i.test(query.trim())).length, 0);
  assert.equal(queries.filter((query) => /^update\b/i.test(query.trim())).length, 1);
  assert.deepEqual(repository.getDecrypted(userId), {
    url: "https://example.com/hooks/original",
    enabled: false,
  });

  sqlite.close();
});

test("removes notification settings", async () => {
  const { createNotificationSettingsRepository } = await repositoryModule;
  const { database, sqlite, userId } = createTestDatabase();
  const repository = createNotificationSettingsRepository(database);
  repository.upsert(userId, "https://example.com/hooks/remove", true);

  repository.remove(userId);

  assert.equal(repository.get(userId), undefined);
  assert.equal(repository.getDecrypted(userId), null);

  sqlite.close();
});

test("returns a safe notification settings view without exposing the webhook URL", async () => {
  const { createNotificationSettingsRepository } = await repositoryModule;
  const { database, sqlite, userId } = createTestDatabase();
  const repository = createNotificationSettingsRepository(database);

  assert.deepEqual(repository.getView(userId), {
    configured: false,
    enabled: false,
    provider: null,
    maskedUrl: null,
  });

  const webhookUrl =
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=notification-secret&extra=topsecret";
  repository.upsert(userId, webhookUrl, true);

  const view = repository.getView(userId);
  assert.deepEqual(view, {
    configured: true,
    enabled: true,
    provider: "wecom",
    maskedUrl: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=***&extra=***",
  });
  assert.equal(JSON.stringify(view).includes("notification-secret"), false);
  assert.equal(JSON.stringify(view).includes("topsecret"), false);
  assert.equal("url" in view, false);

  repository.upsert(
    userId,
    "https://hooks.example.com/secret-token/callback?key=query-token#fragment-token",
    true,
  );
  const genericView = repository.getView(userId);
  assert.equal(genericView.provider, "generic");
  assert.equal(
    /secret-token|callback|query-token|fragment-token/.test(JSON.stringify(genericView)),
    false,
  );

  sqlite.close();
});

test("rejects URL-less creation and enabling when no settings exist", async () => {
  const { createNotificationSettingsRepository } = await repositoryModule;
  const { database, sqlite, userId } = createTestDatabase();
  const repository = createNotificationSettingsRepository(database);

  assert.throws(
    () => repository.upsert(userId, undefined, false),
    /webhook URL is required/i,
  );
  assert.throws(
    () => repository.upsert(userId, undefined, true),
    /cannot enable notification settings without a webhook URL/i,
  );
  assert.equal(repository.get(userId), undefined);

  sqlite.close();
});

test("runtime database initialization is idempotent for notification settings", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "anyrouter-notifications-"));
  const databasePath = path.join(directory, "runtime.db");
  const tsxCli = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  const script = `
    import { initializeDatabase, sqlite } from "./src/lib/db";
    initializeDatabase();
    initializeDatabase();
    const table = sqlite.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'notification_settings'",
    ).get();
    const index = sqlite.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_notification_settings_user'",
    ).get();
    const foreignKey = sqlite.prepare("PRAGMA foreign_key_list(notification_settings)").get();
    console.log(JSON.stringify({ table, index, foreignKey }));
    sqlite.close();
  `;

  try {
    const result = spawnSync(process.execPath, [tsxCli, "-e", script], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_PATH: databasePath },
      encoding: "utf8",
    });

    assert.equal(result.status, 0, result.stderr);
    const initialized = JSON.parse(result.stdout.trim());
    assert.equal(initialized.table.name, "notification_settings");
    assert.equal(initialized.index.name, "idx_notification_settings_user");
    assert.equal(initialized.foreignKey.table, "users");
    assert.equal(initialized.foreignKey.from, "user_id");
    assert.equal(initialized.foreignKey.on_delete, "CASCADE");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
