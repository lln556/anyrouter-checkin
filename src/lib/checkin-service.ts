import { and, eq } from "drizzle-orm";
import type { BrowserContext } from "playwright";

import { now } from "./utils";
import {
  checkinAnyRouterWithStats,
  getAnyRouterBalance,
  isAuthenticationFailure,
  type AnyRouterCredentials,
} from "./anyrouter";
import { createBrowserContext } from "./playwright-browser";
import { db } from "./db";
import { accounts, checkinLogs, type Account } from "./db/schema";
import { decrypt } from "./encryption";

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

const SESSION_EXPIRED_HINT =
  "Session / New-Api-User 无效或已过期，请到账号页更新凭证";

function getCredentials(account: Account): AnyRouterCredentials {
  if (!account.sessionCookie) {
    throw new Error(SESSION_EXPIRED_HINT);
  }
  if (!account.apiUser || account.apiUser === "0") {
    throw new Error("缺少 New-Api-User，请到账号页补全后重试");
  }
  return {
    session: decrypt(account.sessionCookie),
    apiUser: account.apiUser,
  };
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
  let context: BrowserContext | null = null;
  let result: CheckinServiceResult;
  try {
    context = existingContext ?? (await createBrowserContext());
    let credentials: AnyRouterCredentials;
    try {
      credentials = getCredentials(account);
    } catch (error) {
      result = {
        accountId: account.id,
        username: account.anyrouterUsername,
        success: false,
        message: error instanceof Error ? error.message : SESSION_EXPIRED_HINT,
        balance: account.balance,
        usedQuota: account.usedQuota,
        income: null,
      };
      return persistResult(account, result);
    }

    const checkin = await checkinAnyRouterWithStats(context, credentials);
    if (isAuthenticationFailure(checkin.status, { message: checkin.message })) {
      result = {
        accountId: account.id,
        username: account.anyrouterUsername,
        success: false,
        message: SESSION_EXPIRED_HINT,
        balance: account.balance,
        usedQuota: account.usedQuota,
        income: null,
      };
      return persistResult(account, result);
    }

    const balance = checkin.data?.after?.balance ?? account.balance;
    const usedQuota = checkin.data?.after?.usedQuota ?? account.usedQuota;
    let income: number | null = null;
    if (checkin.success && checkin.data?.before && checkin.data.after) {
      income = computeCheckinIncome(
        checkin.data.before.balance,
        checkin.data.before.usedQuota,
        checkin.data.after.balance,
        checkin.data.after.usedQuota,
      );
    }

    result = {
      accountId: account.id,
      username: account.anyrouterUsername,
      success: checkin.success,
      message: checkin.message,
      balance,
      usedQuota,
      income,
    };
    return persistResult(account, result);
  } catch (error) {
    result = {
      accountId: account.id,
      username: account.anyrouterUsername,
      success: false,
      message: error instanceof Error ? error.message : "签到发生未知错误",
      balance: account.balance,
      usedQuota: account.usedQuota,
      income: null,
    };
    return persistResult(account, result);
  } finally {
    runningAccounts.delete(account.id);
    if (!existingContext) await context?.close().catch(() => undefined);
  }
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

function persistResult(account: Account, result: CheckinServiceResult) {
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
        createdAt: timestamp,
      })
      .run();
    tx.update(accounts)
      .set({
        balance: result.balance,
        usedQuota: result.usedQuota,
        lastCheckinAt: result.success ? timestamp : account.lastCheckinAt,
        lastCheckinStatus: result.success ? "success" : "failed",
        updatedAt: timestamp,
      })
      .where(eq(accounts.id, account.id))
      .run();
  });
  return result;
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
        message: error instanceof Error ? error.message : SESSION_EXPIRED_HINT,
        balance: account.balance,
        usedQuota: account.usedQuota,
      };
    }

    const result = await getAnyRouterBalance(context, credentials);
    if (isAuthenticationFailure(result.status, { message: result.message })) {
      return {
        accountId: account.id,
        success: false,
        message: SESSION_EXPIRED_HINT,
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
