import { asc, eq } from "drizzle-orm";
import { z } from "zod";

import { normalizeUtcTimestamp, now } from "./utils";

import type { AuthUser } from "./auth";
import { db } from "./db";
import { systemSettings, users } from "./db/schema";
import type { ApprovalStatus } from "./user-approval";

type Awaitable<T> = T | Promise<T>;
type Authenticate = (request: Request) => Awaitable<AuthUser | null>;

const PROXY_SETTING_KEY = "proxy_url";

export type ProxySettingSource = "database" | "env" | "disabled" | "none";

export type ProxySettingView = {
  configuredProxyUrl: string | null;
  effectiveProxyUrl: string | null;
  source: ProxySettingSource;
};

export type PendingUserView = {
  id: number;
  username: string;
  role: string;
  approvalStatus: ApprovalStatus;
  createdAt: string;
};

export interface ProxySettingsRepository {
  getProxyUrl(): Awaitable<string | null>;
  setProxyUrl(value: string | null): Awaitable<void>;
}

export interface UserApprovalRepository {
  listPendingUsers(): Awaitable<PendingUserView[]>;
  setApprovalStatus(userId: number, status: "approved" | "rejected"): Awaitable<boolean>;
}

function response(data: unknown, status = 200) {
  return Response.json(data, { status });
}

function errorResponse(message: string, status: number) {
  return response({ error: message }, status);
}

async function parseJson(request: Request) {
  try {
    return { ok: true as const, value: await request.json() };
  } catch {
    return { ok: false as const, response: errorResponse("请求内容不是有效的 JSON", 400) };
  }
}

async function requireAdmin(authenticate: Authenticate, request: Request) {
  const user = await authenticate(request);
  if (!user) return { ok: false as const, response: errorResponse("未登录", 401) };
  if (user.role !== "admin") return { ok: false as const, response: errorResponse("无权访问", 403) };
  return { ok: true as const, user };
}

export function validateProxyUrl(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.length > 2048) throw new Error("代理地址过长");

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("代理地址格式无效");
  }

  if (!["http:", "https:", "socks4:", "socks5:"].includes(parsed.protocol)) {
    throw new Error("代理地址仅支持 HTTP、HTTPS、SOCKS4 或 SOCKS5");
  }
  if (parsed.username || parsed.password) {
    throw new Error("代理地址不能包含凭据");
  }
  return trimmed;
}

export function resolveProxyUrl(configuredProxyUrl: string | null, envProxyUrl: string | undefined) {
  if (configuredProxyUrl === "") return null;
  if (configuredProxyUrl) return configuredProxyUrl;
  const envValue = validateProxyUrl(envProxyUrl);
  return envValue;
}

function proxyView(configuredProxyUrl: string | null, envProxyUrl: string | undefined): ProxySettingView {
  const effectiveProxyUrl = resolveProxyUrl(configuredProxyUrl, envProxyUrl);
  const source: ProxySettingSource =
    configuredProxyUrl === ""
      ? "disabled"
      : configuredProxyUrl
        ? "database"
        : effectiveProxyUrl
          ? "env"
          : "none";
  return { configuredProxyUrl, effectiveProxyUrl, source };
}

const proxySchema = z.object({ proxyUrl: z.string().max(2048).optional().nullable() }).strict();

export function createProxySettingsHandlers({
  authenticate,
  repository,
  envProxyUrl = () => process.env.PROXY_URL,
  closeBrowser = async () => undefined,
}: {
  authenticate: Authenticate;
  repository: ProxySettingsRepository;
  envProxyUrl?: () => string | undefined;
  closeBrowser?: () => Awaitable<void>;
}) {
  return {
    async GET(request: Request) {
      const admin = await requireAdmin(authenticate, request);
      if (!admin.ok) return admin.response;
      return response({ setting: proxyView(await repository.getProxyUrl(), envProxyUrl()) });
    },

    async PUT(request: Request) {
      const admin = await requireAdmin(authenticate, request);
      if (!admin.ok) return admin.response;

      const body = await parseJson(request);
      if (!body.ok) return body.response;
      const parsed = proxySchema.safeParse(body.value);
      if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? "请求参数无效", 400);

      try {
        const value = parsed.data.proxyUrl === undefined ? "" : validateProxyUrl(parsed.data.proxyUrl) ?? "";
        await repository.setProxyUrl(value);
        await closeBrowser();
        return response({ setting: proxyView(await repository.getProxyUrl(), envProxyUrl()) });
      } catch (error) {
        return errorResponse(error instanceof Error ? error.message : "代理设置更新失败", 400);
      }
    },
  };
}

const approvalSchema = z.object({ action: z.enum(["approve", "reject"]) }).strict();

export function createUserApprovalHandlers({
  authenticate,
  repository,
}: {
  authenticate: Authenticate;
  repository: UserApprovalRepository;
}) {
  return {
    async GET(request: Request) {
      const admin = await requireAdmin(authenticate, request);
      if (!admin.ok) return admin.response;
      return response({ users: await repository.listPendingUsers() });
    },

    async POST(request: Request, context: { userId: number }) {
      const admin = await requireAdmin(authenticate, request);
      if (!admin.ok) return admin.response;
      if (!Number.isInteger(context.userId) || context.userId <= 0) return errorResponse("用户 ID 无效", 400);

      const body = await parseJson(request);
      if (!body.ok) return body.response;
      const parsed = approvalSchema.safeParse(body.value);
      if (!parsed.success) return errorResponse("审批操作无效", 400);

      const status = parsed.data.action === "approve" ? "approved" : "rejected";
      const updated = await repository.setApprovalStatus(context.userId, status);
      return updated ? response({ success: true }) : errorResponse("用户不存在", 404);
    },
  };
}

export function createAdminSettingsRepository(database = db): ProxySettingsRepository {
  return {
    getProxyUrl() {
      return (
        database
          .select({ value: systemSettings.value })
          .from(systemSettings)
          .where(eq(systemSettings.key, PROXY_SETTING_KEY))
          .get()?.value ?? null
      );
    },
    setProxyUrl(value) {
      database
        .insert(systemSettings)
        .values({ key: PROXY_SETTING_KEY, value: value ?? "", updatedAt: now() })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: { value: value ?? "", updatedAt: now() },
        })
        .run();
    },
  };
}

export function createUserApprovalRepository(database = db): UserApprovalRepository {
  return {
    listPendingUsers() {
      return database
        .select({
          id: users.id,
          username: users.username,
          role: users.role,
          approvalStatus: users.approvalStatus,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.approvalStatus, "pending"))
        .orderBy(asc(users.createdAt), asc(users.id))
        .all()
        .map((user) => ({
          ...user,
          createdAt: normalizeUtcTimestamp(user.createdAt) ?? user.createdAt,
        })) as PendingUserView[];
    },
    setApprovalStatus(userId, status) {
      const updated = database
        .update(users)
        .set({ approvalStatus: status, updatedAt: now() })
        .where(eq(users.id, userId))
        .returning({ id: users.id })
        .get();
      return Boolean(updated);
    },
  };
}
