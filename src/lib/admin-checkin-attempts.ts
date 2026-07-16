import { count, desc, eq, sql } from "drizzle-orm";

import type { AuthUser } from "./auth";
import { db } from "./db";
import { accounts, checkinAttempts, users } from "./db/schema";
import { normalizeUtcTimestamp } from "./utils";

type Database = typeof db;
type Awaitable<T> = T | Promise<T>;

export type AttemptPagination = { page: number; pageSize: number; accountId?: number };

function parsePositive(value: string | null, fallback: number, maximum?: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || (maximum && parsed > maximum)) return null;
  return parsed;
}

function parsePagination(request: Request): AttemptPagination | null {
  const params = new URL(request.url).searchParams;
  if (["page", "pageSize", "accountId"].some((key) => params.getAll(key).length > 1)) {
    return null;
  }
  const page = parsePositive(params.get("page"), 1);
  const pageSize = parsePositive(params.get("pageSize"), 20, 100);
  const accountId = params.has("accountId") ? parsePositive(params.get("accountId"), 0) : undefined;
  if (page === null || pageSize === null || accountId === null) return null;
  return { page, pageSize, ...(accountId ? { accountId } : {}) };
}

export function listCheckinAttempts(
  { page, pageSize, accountId }: AttemptPagination,
  database: Database = db,
) {
  const condition = accountId ? eq(checkinAttempts.accountId, accountId) : undefined;
  const rows = database
    .select({
      id: checkinAttempts.id,
      operationId: checkinAttempts.operationId,
      accountId: checkinAttempts.accountId,
      accountName: accounts.anyrouterUsername,
      ownerUsername: users.username,
      attemptNumber: checkinAttempts.attemptNumber,
      operationAttemptCount: sql<number>`(
        SELECT MAX(operation_attempts.attempt_number)
        FROM checkin_attempts AS operation_attempts
        WHERE operation_attempts.operation_id = ${checkinAttempts.operationId}
      )`,
      nodeName: checkinAttempts.nodeName,
      nodeType: checkinAttempts.nodeType,
      outboundIp: checkinAttempts.outboundIp,
      success: checkinAttempts.success,
      statusCode: checkinAttempts.statusCode,
      message: checkinAttempts.message,
      durationMs: checkinAttempts.durationMs,
      createdAt: checkinAttempts.createdAt,
    })
    .from(checkinAttempts)
    .innerJoin(accounts, eq(checkinAttempts.accountId, accounts.id))
    .innerJoin(users, eq(checkinAttempts.userId, users.id))
    .where(condition)
    .orderBy(desc(checkinAttempts.createdAt), desc(checkinAttempts.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .all()
    .map((row) => ({
      ...row,
      createdAt: normalizeUtcTimestamp(row.createdAt) ?? row.createdAt,
    }));
  const total = database
    .select({ value: count() })
    .from(checkinAttempts)
    .where(condition)
    .get()?.value ?? 0;
  return { attempts: rows, total };
}

export function createAdminCheckinAttemptsHandler({
  authenticate,
  listAttempts,
}: {
  authenticate: (request: Request) => Awaitable<AuthUser | null>;
  listAttempts: (pagination: AttemptPagination) => Awaitable<ReturnType<typeof listCheckinAttempts>>;
}) {
  return async function GET(request: Request) {
    const user = await authenticate(request);
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "无权访问" }, { status: 403 });
    const pagination = parsePagination(request);
    if (!pagination) return Response.json({ error: "分页参数无效" }, { status: 400 });
    try {
      const result = await listAttempts(pagination);
      return Response.json({
        attempts: result.attempts,
        pagination: { ...pagination, total: result.total },
      });
    } catch {
      return Response.json({ error: "签到尝试记录获取失败" }, { status: 500 });
    }
  };
}

export const adminCheckinAttemptsGET = createAdminCheckinAttemptsHandler({
  authenticate: async (request) =>
    (await import("./auth")).getAuthenticatedUser(
      request as Parameters<typeof import("./auth").getAuthenticatedUser>[0],
    ),
  listAttempts: (pagination) => listCheckinAttempts(pagination),
});
