import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { verifyPassword } from "../src/lib/auth";
import {
  bootstrapAdmin,
  parseAdminConfig,
  type AdminRepository,
} from "../src/lib/admin-bootstrap";

type StoredUser = {
  id: number;
  username: string;
  password: string;
  role: string;
  approvalStatus: string;
  updatedAt: string;
};

function createRepository(initialUsers: StoredUser[] = []) {
  const users = new Map(initialUsers.map((user) => [user.username, { ...user }]));
  const upserted: Parameters<AdminRepository["upsert"]>[0][] = [];

  const repository: AdminRepository = {
    findByUsername(username) {
      return users.get(username) ?? null;
    },
    upsert(values) {
      upserted.push(values);
      const existing = users.get(values.username);
      users.set(values.username, {
        id: existing?.id ?? users.size + 1,
        ...values,
      });
    },
  };

  return { repository, users, upserted };
}

test("returns null when admin credentials are not configured", () => {
  assert.equal(parseAdminConfig({}), null);
});

test("reports the missing username variable", () => {
  assert.throws(
    () => parseAdminConfig({ ADMIN_PASSWORD: "password123" }),
    /ADMIN_USERNAME/,
  );
});

test("reports the missing password variable", () => {
  assert.throws(
    () => parseAdminConfig({ ADMIN_USERNAME: "operator" }),
    /ADMIN_PASSWORD/,
  );
});

test("rejects usernames outside the supported format and length", () => {
  for (const username of ["ab", "a".repeat(33), "not allowed", "管理员"]) {
    assert.throws(
      () => parseAdminConfig({ ADMIN_USERNAME: username, ADMIN_PASSWORD: "password123" }),
      /ADMIN_USERNAME/,
    );
  }
});

test("rejects passwords outside the supported length", () => {
  for (const password of ["x".repeat(7), "x".repeat(129)]) {
    assert.throws(
      () => parseAdminConfig({ ADMIN_USERNAME: "operator", ADMIN_PASSWORD: password }),
      /ADMIN_PASSWORD/,
    );
  }
});

test("accepts passwords at both supported length boundaries", () => {
  for (const password of ["x".repeat(8), "x".repeat(72), "中".repeat(24)]) {
    assert.deepEqual(parseAdminConfig({ ADMIN_USERNAME: "operator", ADMIN_PASSWORD: password }), {
      username: "operator",
      password,
    });
  }
});

test("rejects passwords that bcrypt would truncate after 72 UTF-8 bytes", () => {
  for (const password of ["x".repeat(73), "x".repeat(128), "中".repeat(25)]) {
    assert.throws(
      () => parseAdminConfig({ ADMIN_USERNAME: "operator", ADMIN_PASSWORD: password }),
      /72 UTF-8 bytes/,
    );
  }
});

test("normalizes configured usernames", () => {
  assert.deepEqual(
    parseAdminConfig({ ADMIN_USERNAME: "  Root.Admin  ", ADMIN_PASSWORD: "password123" }),
    { username: "root.admin", password: "password123" },
  );
});

test("creates a missing administrator with a bcrypt password hash", async () => {
  const state = createRepository();

  await bootstrapAdmin(
    { ADMIN_USERNAME: "New.Admin", ADMIN_PASSWORD: "new-password" },
    state.repository,
  );

  assert.equal(state.upserted.length, 1);
  assert.equal(state.upserted[0].username, "new.admin");
  assert.equal(state.upserted[0].role, "admin");
  assert.equal(state.upserted[0].approvalStatus, "approved");
  assert.notEqual(state.upserted[0].password, "new-password");
  assert.equal(await verifyPassword("new-password", state.upserted[0].password), true);
});

test("upgrades an existing user and replaces the password hash", async () => {
  const state = createRepository([
    {
      id: 42,
      username: "operator",
      password: "old-hash",
      role: "user",
      approvalStatus: "pending",
      updatedAt: "2025-01-01T00:00:00.000Z",
    },
  ]);

  await bootstrapAdmin(
    { ADMIN_USERNAME: "operator", ADMIN_PASSWORD: "upgraded-password" },
    state.repository,
  );

  assert.equal(state.upserted.length, 1);
  assert.equal(state.upserted[0].role, "admin");
  assert.equal(
    await verifyPassword("upgraded-password", state.upserted[0].password),
    true,
  );
  assert.notEqual(state.upserted[0].updatedAt, "2025-01-01T00:00:00.000Z");
  assert.equal(state.users.get("operator")?.id, 42);
  assert.equal(state.users.get("operator")?.role, "admin");
  assert.equal(state.users.get("operator")?.approvalStatus, "approved");
});

test("refreshes the password and timestamp for an existing administrator", async () => {
  const state = createRepository([
    {
      id: 7,
      username: "root",
      password: "previous-hash",
      role: "admin",
      approvalStatus: "approved",
      updatedAt: "2025-01-01T00:00:00.000Z",
    },
  ]);

  await bootstrapAdmin(
    { ADMIN_USERNAME: "ROOT", ADMIN_PASSWORD: "rotated-password" },
    state.repository,
  );

  assert.equal(state.upserted.length, 1);
  assert.equal(state.upserted[0].role, "admin");
  assert.equal(
    await verifyPassword("rotated-password", state.upserted[0].password),
    true,
  );
  assert.notEqual(state.upserted[0].updatedAt, "2025-01-01T00:00:00.000Z");
  assert.equal(state.users.get("root")?.id, 7);
});

test("keeps the session version when the configured administrator is unchanged", async () => {
  const password = await import("../src/lib/auth").then(({ hashPassword }) =>
    hashPassword("same-password"));
  const state = createRepository([
    {
      id: 8,
      username: "root",
      password,
      role: "admin",
      approvalStatus: "approved",
      updatedAt: "2026-07-16T00:00:00.000Z",
    },
  ]);

  await bootstrapAdmin(
    { ADMIN_USERNAME: "root", ADMIN_PASSWORD: "same-password" },
    state.repository,
  );

  assert.equal(state.upserted.length, 0);
  assert.equal(state.users.get("root")?.updatedAt, "2026-07-16T00:00:00.000Z");
});

test("does not access the repository when admin credentials are absent", async () => {
  const repository: AdminRepository = {
    findByUsername() {
      throw new Error("repository should not be accessed");
    },
    upsert() {
      throw new Error("repository should not be accessed");
    },
  };

  await bootstrapAdmin({}, repository);
});

test("concurrent real bootstrap calls atomically converge on one administrator", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "anyrouter-admin-concurrent-"));
  const databasePath = path.join(directory, "runtime.db");
  const tsxCli = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  const script = `
    process.env.ADMIN_USERNAME = "Concurrent.Admin";
    process.env.ADMIN_PASSWORD = "password123";

    void (async () => {
      const { ensureConfiguredAdmin } = await import("./src/lib/admin-bootstrap");
      await Promise.all([ensureConfiguredAdmin(), ensureConfiguredAdmin()]);
      const { sqlite } = await import("./src/lib/db");
      const rows = sqlite.prepare(
        "SELECT username, role, COUNT(*) AS count FROM users WHERE username = ?",
      ).all("concurrent.admin");
      console.log(JSON.stringify(rows));
      sqlite.close();
    })();
  `;

  try {
    const result = spawnSync(process.execPath, [tsxCli, "-e", script], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_PATH: databasePath },
      encoding: "utf8",
    });

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.trim()), [
      { username: "concurrent.admin", role: "admin", count: 1 },
    ]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("instrumentation register propagates admin configuration failures", () => {
  const tsxCli = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  const script = `
    process.env.NEXT_RUNTIME = "nodejs";
    process.env.DISABLE_CRON = "true";
    process.env.ADMIN_USERNAME = "operator";
    delete process.env.ADMIN_PASSWORD;

    void (async () => {
      const { register } = await import("./src/instrumentation");
      try {
        await register();
        console.log(JSON.stringify({ resolved: true }));
      } catch (error) {
        console.log(JSON.stringify({ resolved: false, message: String(error) }));
      }
    })();
  `;

  const result = spawnSync(process.execPath, [tsxCli, "-e", script], {
    cwd: process.cwd(),
    env: { ...process.env },
    encoding: "utf8",
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    resolved: false,
    message: "Error: ADMIN_PASSWORD is required when ADMIN_USERNAME is set",
  });
});

test("instrumentation register waits until the configured admin exists", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "anyrouter-admin-bootstrap-"));
  const databasePath = path.join(directory, "runtime.db");
  const tsxCli = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  const script = `
    process.env.NEXT_RUNTIME = "nodejs";
    process.env.DISABLE_CRON = "true";
    process.env.ADMIN_USERNAME = "Wait.Admin";
    process.env.ADMIN_PASSWORD = "password123";

    void (async () => {
      const { register } = await import("./src/instrumentation");
      await register();
      const { db, sqlite } = await import("./src/lib/db");
      const { users } = await import("./src/lib/db/schema");
      const user = db.select().from(users).get();
      console.log(JSON.stringify(user));
      sqlite.close();
    })();
  `;

  try {
    const result = spawnSync(process.execPath, [tsxCli, "-e", script], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_PATH: databasePath },
      encoding: "utf8",
    });

    assert.equal(result.status, 0, result.stderr);
    const user = JSON.parse(result.stdout.trim());
    assert.equal(user.username, "wait.admin");
    assert.equal(user.role, "admin");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
