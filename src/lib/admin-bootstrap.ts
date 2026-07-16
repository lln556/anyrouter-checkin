import { truncates } from "bcryptjs";
import { eq } from "drizzle-orm";

import { hashPassword, verifyPassword } from "./auth";
import { now } from "./utils";

export type AdminConfig = {
  username: string;
  password: string;
};

type AdminUpsert = {
  username: string;
  password: string;
  role: "admin";
  approvalStatus: "approved";
  updatedAt: string;
};

type MaybePromise<T> = T | Promise<T>;

export type AdminRepository = {
  findByUsername(username: string): MaybePromise<{
    password: string;
    role: string;
    approvalStatus: string;
  } | null>;
  upsert(values: AdminUpsert): MaybePromise<void>;
};

type AdminEnvironment = Record<string, string | undefined>;

export function parseAdminConfig(env: AdminEnvironment): AdminConfig | null {
  const rawUsername = env.ADMIN_USERNAME;
  const password = env.ADMIN_PASSWORD;

  if (!rawUsername && !password) return null;
  if (!rawUsername) throw new Error("ADMIN_USERNAME is required when ADMIN_PASSWORD is set");
  if (!password) throw new Error("ADMIN_PASSWORD is required when ADMIN_USERNAME is set");

  const username = rawUsername.trim().toLowerCase();
  if (username.length < 3 || username.length > 32 || !/^[a-z0-9_.-]+$/.test(username)) {
    throw new Error(
      "ADMIN_USERNAME must be 3-32 characters and contain only lowercase letters, numbers, dots, underscores, or hyphens",
    );
  }
  if (password.length < 8 || password.length > 128) {
    throw new Error("ADMIN_PASSWORD must be 8-128 characters");
  }
  if (truncates(password)) {
    throw new Error("ADMIN_PASSWORD must not exceed 72 UTF-8 bytes");
  }

  return { username, password };
}

export async function bootstrapAdmin(
  env: AdminEnvironment,
  repository: AdminRepository,
): Promise<void> {
  const config = parseAdminConfig(env);
  if (!config) return;

  await applyAdminConfig(config, repository);
}

async function applyAdminConfig(
  config: AdminConfig,
  repository: AdminRepository,
): Promise<void> {
  const existing = await repository.findByUsername(config.username);
  const passwordMatches = existing
    ? await verifyPassword(config.password, existing.password).catch(() => false)
    : false;
  if (
    existing &&
    passwordMatches &&
    existing.role === "admin" &&
    existing.approvalStatus === "approved"
  ) {
    return;
  }

  const password = passwordMatches && existing
    ? existing.password
    : await hashPassword(config.password);
  await repository.upsert({
    username: config.username,
    password,
    role: "admin",
    approvalStatus: "approved",
    updatedAt: now(),
  });
}

export async function ensureConfiguredAdmin(): Promise<void> {
  const config = parseAdminConfig(process.env);
  if (!config) return;

  const [{ db }, { users }] = await Promise.all([import("./db"), import("./db/schema")]);
  const repository: AdminRepository = {
    findByUsername(username) {
      return db
        .select({
          password: users.password,
          role: users.role,
          approvalStatus: users.approvalStatus,
        })
        .from(users)
        .where(eq(users.username, username))
        .get() ?? null;
    },
    upsert(values) {
      db.insert(users)
        .values(values)
        .onConflictDoUpdate({
          target: users.username,
          set: {
            password: values.password,
            role: values.role,
            approvalStatus: values.approvalStatus,
            updatedAt: values.updatedAt,
          },
        })
        .run();
    },
  };

  await applyAdminConfig(config, repository);
}
