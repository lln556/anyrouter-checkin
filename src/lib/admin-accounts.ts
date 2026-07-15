import { count, desc, eq } from "drizzle-orm";

import type { AuthUser } from "./auth";
import { getAccountCheckinSummaries, type AccountCheckinSummary } from "./checkin-summary";
import { accounts, users } from "./db/schema";
import { normalizeUtcTimestamp } from "./utils";

export type PlatformAccountView = {
  id: number;
  username: string;
  ownerUsername: string;
  balance: number | null;
  usedQuota: number | null;
  isActive: boolean;
  lastCheckinAt: string | null;
  lastCheckinStatus: string | null;
  todayCheckinAt: string | null;
  todayCheckinStatus: "success" | "failed" | null;
  todayCheckinMessage: string | null;
  todayCheckinIncome: number | null;
  totalCheckinIncome: number;
  createdAt: string;
};

export type Pagination = {
  page: number;
  pageSize: number;
};

export type PlatformAccountsResult = {
  accounts: PlatformAccountView[];
  total: number;
};

type Awaitable<T> = T | Promise<T>;
type Database = typeof import("./db").db;

type AdminAccountsDependencies = {
  authenticate: (request: Request) => Awaitable<AuthUser | null>;
  listAccounts: (pagination: Pagination) => Awaitable<PlatformAccountsResult>;
};

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status });
}

function parseIntegerParameter(
  searchParams: URLSearchParams,
  name: string,
  defaultValue: number,
  maximum?: number,
) {
  const values = searchParams.getAll(name);
  if (values.length === 0) return defaultValue;
  if (values.length !== 1 || !/^\d+$/.test(values[0] ?? "")) return null;

  const value = Number(values[0]);
  if (!Number.isSafeInteger(value) || value < 1 || (maximum !== undefined && value > maximum)) {
    return null;
  }
  return value;
}

function parsePagination(request: Request): Pagination | null {
  const searchParams = new URL(request.url).searchParams;
  const page = parseIntegerParameter(searchParams, "page", 1);
  const pageSize = parseIntegerParameter(searchParams, "pageSize", 20, 100);
  if (page === null || pageSize === null || !Number.isSafeInteger((page - 1) * pageSize)) {
    return null;
  }
  return { page, pageSize };
}

export function createAdminAccountsHandler({
  authenticate,
  listAccounts,
}: AdminAccountsDependencies) {
  return async function GET(request: Request) {
    const user = await authenticate(request);
    if (!user) return errorResponse("未登录", 401);
    if (user.role !== "admin") return errorResponse("无权访问", 403);

    const pagination = parsePagination(request);
    if (!pagination) return errorResponse("分页参数无效", 400);

    try {
      const result = await listAccounts(pagination);
      return Response.json({
        accounts: result.accounts,
        pagination: { ...pagination, total: result.total },
      });
    } catch {
      return errorResponse("账号列表获取失败", 500);
    }
  };
}

export async function listPlatformAccounts(
  { page, pageSize }: Pagination,
  database?: Database,
  clock: () => Date = () => new Date(),
): Promise<PlatformAccountsResult> {
  const targetDatabase = database ?? (await import("./db")).db;
  const result = targetDatabase.transaction((tx) => {
    const selectedAccounts = tx
      .select({
        id: accounts.id,
        username: accounts.anyrouterUsername,
        ownerUsername: users.username,
        balance: accounts.balance,
        usedQuota: accounts.usedQuota,
        isActive: accounts.isActive,
        lastCheckinAt: accounts.lastCheckinAt,
        lastCheckinStatus: accounts.lastCheckinStatus,
        extraData: accounts.extraData,
        createdAt: accounts.createdAt,
      })
      .from(accounts)
      .innerJoin(users, eq(accounts.userId, users.id))
      .orderBy(desc(accounts.createdAt), desc(accounts.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .all();
    const total = tx
      .select({ value: count() })
      .from(accounts)
      .innerJoin(users, eq(accounts.userId, users.id))
      .get()?.value ?? 0;
    return { accounts: selectedAccounts, total };
  });
  const summaries = getAccountCheckinSummaries(
    result.accounts,
    targetDatabase,
    clock,
  );
  return {
    accounts: result.accounts.map((account) => {
      const summary = summaries.get(account.id) ?? emptySummary();
      return {
      id: account.id,
      username: account.username,
      ownerUsername: account.ownerUsername,
      balance: account.balance,
      usedQuota: account.usedQuota,
      isActive: account.isActive,
      lastCheckinAt: normalizeUtcTimestamp(account.lastCheckinAt),
      lastCheckinStatus: account.lastCheckinStatus,
      createdAt: normalizeUtcTimestamp(account.createdAt) ?? account.createdAt,
      todayCheckinAt: summary.todayCheckinAt,
      todayCheckinStatus: summary.todayCheckinStatus,
      todayCheckinMessage: summary.todayCheckinMessage,
      todayCheckinIncome: summary.todayCheckinIncome,
      totalCheckinIncome: summary.totalCheckinIncome,
    };
    }),
    total: result.total,
  };
}

function emptySummary(): AccountCheckinSummary {
  return {
    todayCheckinAt: null,
    todayCheckinStatus: null,
    todayCheckinMessage: null,
    todayCheckinIncome: null,
    totalCheckinIncome: 0,
    checkinCalendar: [],
    checkinCalendarStartMonth: null,
    checkinCalendarEndMonth: null,
  };
}

export const adminAccountsGET = createAdminAccountsHandler({
  authenticate: async (request) =>
    (await import("./auth")).getAuthenticatedUser(
      request as Parameters<typeof import("./auth").getAuthenticatedUser>[0],
    ),
  listAccounts: listPlatformAccounts,
});
