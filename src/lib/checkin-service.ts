import { randomUUID } from "node:crypto";
import { isIP } from "node:net";

import { and, eq, inArray, sql } from "drizzle-orm";
import type { BrowserContext } from "playwright";

import { now, shanghaiDayBounds } from "./utils";
import {
  checkinAnyRouterWithStats,
  getAnyRouterBalance,
  normalizeAccessToken,
  type AnyRouterCredentials,
} from "./anyrouter";
import { createBrowserContext } from "./playwright-browser";
import { db } from "./db";
import { accounts, checkinAttempts, checkinLogs, type Account } from "./db/schema";
import { decrypt } from "./encryption";
import {
  runCheckinWithRetry,
  withManagedCheckinLock,
  type RetryAttemptOutcome,
} from "./checkin-retry";
import { createMihomoController, getMihomoSettings } from "./mihomo";

export type CheckinServiceResult = {
  accountId: number;
  username: string;
  success: boolean;
  message: string;
  balance: number | null;
  usedQuota: number | null;
  income: number | null;
};

export type BalanceServiceResult = {
  accountId: number;
  success: boolean;
  message: string;
  balance: number | null;
  usedQuota: number | null;
};

const runningAccounts = new Set<number>();

const ACCESS_TOKEN_INVALID_HINT =
  "访问令牌（PAT）无效、已过期或仍为旧版 Session，请到账号页更新为 nap_ 开头的访问令牌";

function getCredentials(account: Account): AnyRouterCredentials {
  if (!account.sessionCookie) {
    throw new Error(ACCESS_TOKEN_INVALID_HINT);
  }
  const accessToken = normalizeAccessToken(decrypt(account.sessionCookie));
  if (!accessToken) {
    throw new Error(ACCESS_TOKEN_INVALID_HINT);
  }
  return { accessToken };
}

export async function checkinAccount(
  account: Account,
  existingContext?: BrowserContext,
): Promise<CheckinServiceResult> {
  if (runningAccounts.has(account.id)) {
    return {
      accountId: account.id,
      username: account.anyrouterUsername,
      success: false,
      message: "该账号正在签到，请稍后重试",
      balance: account.balance,
      usedQuota: account.usedQuota,
      income: null,
    };
  }

  runningAccounts.add(account.id);
  try {
    const settings = getMihomoSettings();
    const managed = settings.enabled && Boolean(settings.subscriptionUrl) && !existingContext;
    return await withManagedCheckinLock(managed, () =>
      executeCheckinOperation(
        account,
        existingContext,
        managed,
        managed ? settings.maxRetries : 0,
      ));
  } catch (error) {
    const result = {
      accountId: account.id,
      username: account.anyrouterUsername,
      success: false,
      message: error instanceof Error ? error.message : "签到发生未知错误",
      balance: account.balance,
      usedQuota: account.usedQuota,
      income: null,
    };
    return persistResult(account, result, {
      operationId: randomUUID(),
      attemptCount: 1,
      proxyNode: null,
      proxyIp: null,
    });
  } finally {
    runningAccounts.delete(account.id);
  }
}

async function getOutboundIp(context: BrowserContext) {
  try {
    const response = await context.request.get("https://api.ipify.org?format=json", {
      timeout: 8_000,
    });
    if (!response.ok()) return null;
    const body = await response.json() as { ip?: unknown };
    return typeof body.ip === "string" && isIP(body.ip) ? body.ip : null;
  } catch {
    return null;
  }
}

async function executeAttempt(
  account: Account,
  credentials: AnyRouterCredentials,
  existingContext: BrowserContext | undefined,
  captureIp: boolean,
): Promise<RetryAttemptOutcome<CheckinServiceResult>> {
  const context = existingContext ?? (await createBrowserContext());
  try {
    const outboundIp = captureIp ? await getOutboundIp(context) : null;
    const checkin = await checkinAnyRouterWithStats(context, credentials);
    if (checkin.failureKind === "auth") {
      const result = {
        accountId: account.id,
        username: account.anyrouterUsername,
        success: false,
        message: ACCESS_TOKEN_INVALID_HINT,
        balance: account.balance,
        usedQuota: account.usedQuota,
        income: null,
      };
      return {
        value: result,
        success: false,
        statusCode: checkin.status,
        message: result.message,
        failureKind: "auth",
        outboundIp,
      };
    }

    const balance = checkin.data?.after?.balance ?? account.balance;
    const usedQuota = checkin.data?.after?.usedQuota ?? account.usedQuota;
    const income = checkin.success
      ? checkin.data?.awarded !== null && checkin.data?.awarded !== undefined
        ? Number(Math.max(0, checkin.data.awarded).toFixed(6))
        : checkin.data?.before && checkin.data.after
          ? computeCheckinIncome(
              checkin.data.before.balance,
              checkin.data.before.usedQuota,
              checkin.data.after.balance,
              checkin.data.after.usedQuota,
            )
          : null
      : null;
    const result = {
      accountId: account.id,
      username: account.anyrouterUsername,
      success: checkin.success,
      message: checkin.message,
      balance,
      usedQuota,
      income,
    };
    return {
      value: result,
      success: result.success,
      statusCode: checkin.status,
      message: result.message,
      failureKind: checkin.failureKind,
      outboundIp,
    };
  } catch (error) {
    const result = {
      accountId: account.id,
      username: account.anyrouterUsername,
      success: false,
      message: error instanceof Error ? error.message : "签到发生未知错误",
      balance: account.balance,
      usedQuota: account.usedQuota,
      income: null,
    };
    return {
      value: result,
      success: false,
      statusCode: null,
      message: result.message,
      outboundIp: null,
    };
  } finally {
    if (!existingContext) await context.close().catch(() => undefined);
  }
}

async function executeCheckinOperation(
  account: Account,
  existingContext: BrowserContext | undefined,
  managed: boolean,
  maxRetries: number,
) {
  const operationId = randomUUID();
  let credentials: AnyRouterCredentials;
  try {
    credentials = getCredentials(account);
  } catch (error) {
    const result = {
      accountId: account.id,
      username: account.anyrouterUsername,
      success: false,
      message: error instanceof Error ? error.message : ACCESS_TOKEN_INVALID_HINT,
      balance: account.balance,
      usedQuota: account.usedQuota,
      income: null,
    };
    persistAttempt(account, operationId, 1, null, null, null, {
      success: false,
      statusCode: null,
      message: result.message,
    }, 0);
    return persistResult(account, result, {
      operationId,
      attemptCount: 1,
      proxyNode: null,
      proxyIp: null,
    });
  }

  const controller = createMihomoController();
  const execution = await runCheckinWithRetry({
    maxRetries,
    getMetadata: async () => {
      if (!managed) return { nodeName: null, nodeType: null };
      const node = await controller.currentNode();
      return { nodeName: node?.name ?? null, nodeType: node?.type ?? null };
    },
    attempt: () => executeAttempt(account, credentials, existingContext, managed),
    switchNode: () => controller.selectNextNode(),
    recordAttempt: (attempt) => persistAttempt(
      account,
      operationId,
      attempt.attemptNumber,
      attempt.nodeName,
      attempt.nodeType,
      attempt.outboundIp,
      attempt,
      attempt.durationMs,
    ),
  });
  const lastAttempt = execution.attempts.at(-1)!;
  const result = {
    ...execution.outcome.value,
    message: execution.outcome.message,
  };
  return persistResult(account, result, {
    operationId,
    attemptCount: execution.attempts.length,
    proxyNode: lastAttempt.nodeName,
    proxyIp: lastAttempt.outboundIp,
  });
}

function computeCheckinIncome(
  previousBalance: number | null,
  previousUsedQuota: number | null,
  currentBalance: number | null,
  currentUsedQuota: number | null,
) {
  if (
    previousBalance === null ||
    previousUsedQuota === null ||
    currentBalance === null ||
    currentUsedQuota === null
  ) {
    return null;
  }
  const income = currentBalance - previousBalance + (currentUsedQuota - previousUsedQuota);
  return Number.isFinite(income) ? Number(Math.max(0, income).toFixed(6)) : null;
}

function persistAttempt(
  account: Account,
  operationId: string,
  attemptNumber: number,
  nodeName: string | null,
  nodeType: string | null,
  outboundIp: string | null,
  outcome: { success: boolean; statusCode: number | null; message: string },
  durationMs: number,
) {
  db.insert(checkinAttempts).values({
    operationId,
    accountId: account.id,
    userId: account.userId,
    attemptNumber,
    nodeName,
    nodeType,
    outboundIp,
    success: outcome.success,
    statusCode: outcome.statusCode,
    message: outcome.message,
    durationMs,
    createdAt: now(),
  }).run();
}

function persistResult(
  account: Account,
  result: CheckinServiceResult,
  metadata: {
    operationId: string;
    attemptCount: number;
    proxyNode: string | null;
    proxyIp: string | null;
  },
) {
  const timestamp = now();
  db.transaction((tx) => {
    tx.insert(checkinLogs)
      .values({
        accountId: account.id,
        userId: account.userId,
        success: result.success,
        message: result.message,
        balance: result.balance,
        usedQuota: result.usedQuota,
        income: result.income,
        operationId: metadata.operationId,
        attemptCount: metadata.attemptCount,
        proxyNode: metadata.proxyNode,
        proxyIp: metadata.proxyIp,
        createdAt: timestamp,
      })
      .run();
    tx.update(accounts)
      .set({
        balance: result.balance,
        usedQuota: result.usedQuota,
        lastCheckinAt: timestamp,
        lastCheckinStatus: result.success ? "success" : "failed",
        updatedAt: timestamp,
      })
      .where(eq(accounts.id, account.id))
      .run();
  });
  return result;
}

type Database = typeof db;

export function listUnsucceededActiveAccountsToday(
  database: Database = db,
  nowDate: Date = new Date(),
): Account[] {
  const activeAccounts = database
    .select()
    .from(accounts)
    .where(eq(accounts.isActive, true))
    .all();
  if (activeAccounts.length === 0) return [];

  const { start, end } = shanghaiDayBounds(nowDate);
  const succeededRows = database
    .select({ accountId: checkinLogs.accountId })
    .from(checkinLogs)
    .where(
      and(
        eq(checkinLogs.success, true),
        inArray(checkinLogs.accountId, activeAccounts.map((account) => account.id)),
        sql`datetime(${checkinLogs.createdAt}) >= datetime(${start.toISOString()})`,
        sql`datetime(${checkinLogs.createdAt}) < datetime(${end.toISOString()})`,
      ),
    )
    .all();
  const succeededIds = new Set(succeededRows.map((row) => row.accountId));
  return activeAccounts.filter((account) => !succeededIds.has(account.id));
}

export function hasFailedCheckinTodayForAccounts(
  accountIds: number[],
  database: Database = db,
  nowDate: Date = new Date(),
): boolean {
  if (accountIds.length === 0) return false;

  const { start, end } = shanghaiDayBounds(nowDate);
  const failedRow = database
    .select({ id: checkinLogs.id })
    .from(checkinLogs)
    .where(
      and(
        eq(checkinLogs.success, false),
        inArray(checkinLogs.accountId, accountIds),
        sql`datetime(${checkinLogs.createdAt}) >= datetime(${start.toISOString()})`,
        sql`datetime(${checkinLogs.createdAt}) < datetime(${end.toISOString()})`,
      ),
    )
    .limit(1)
    .get();
  return Boolean(failedRow);
}

export async function checkinAccountsForUser(userId: number) {
  const userAccounts = db
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.isActive, true)))
    .all();
  return checkinAccountList(userAccounts);
}

export async function checkinAllActiveAccounts() {
  const activeAccounts = db.select().from(accounts).where(eq(accounts.isActive, true)).all();
  return checkinAccountList(activeAccounts);
}

export async function checkinActiveAccountsByIds(
  accountIds: number[],
): Promise<CheckinServiceResult[]> {
  const uniqueIds = Array.from(new Set(accountIds));
  if (uniqueIds.length === 0) return [];
  const rows = db
    .select()
    .from(accounts)
    .where(and(eq(accounts.isActive, true), inArray(accounts.id, uniqueIds)))
    .all();
  return checkinAccountList(rows);
}

async function checkinAccountList(accountList: Account[]) {
  if (accountList.length === 0) return [];
  const results = new Array<CheckinServiceResult>(accountList.length);
  const concurrency = Math.min(2, accountList.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (nextIndex < accountList.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await checkinAccount(accountList[index]!);
      }
    }),
  );
  return results;
}

export async function getOwnedAccount(accountId: number, userId: number) {
  return db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
    .get();
}

export async function refreshAccountBalance(
  account: Account,
  existingContext?: BrowserContext,
): Promise<BalanceServiceResult> {
  const context = existingContext ?? (await createBrowserContext());
  try {
    let credentials: AnyRouterCredentials;
    try {
      credentials = getCredentials(account);
    } catch (error) {
      return {
        accountId: account.id,
        success: false,
        message: error instanceof Error ? error.message : ACCESS_TOKEN_INVALID_HINT,
        balance: account.balance,
        usedQuota: account.usedQuota,
      };
    }

    const result = await getAnyRouterBalance(context, credentials);
    if (result.failureKind === "auth") {
      return {
        accountId: account.id,
        success: false,
        message: ACCESS_TOKEN_INVALID_HINT,
        balance: account.balance,
        usedQuota: account.usedQuota,
      };
    }

    if (!result.success || !result.data) {
      return {
        accountId: account.id,
        success: false,
        message: result.message,
        balance: account.balance,
        usedQuota: account.usedQuota,
      };
    }
    const usedQuota = result.data.usedQuota ?? account.usedQuota;
    db.update(accounts)
      .set({ balance: result.data.balance, usedQuota, updatedAt: now() })
      .where(eq(accounts.id, account.id))
      .run();
    return {
      accountId: account.id,
      success: true,
      message: result.message,
      balance: result.data.balance,
      usedQuota,
    };
  } catch (error) {
    return {
      accountId: account.id,
      success: false,
      message: error instanceof Error ? error.message : "余额刷新失败",
      balance: account.balance,
      usedQuota: account.usedQuota,
    };
  } finally {
    if (!existingContext) await context.close().catch(() => undefined);
  }
}
