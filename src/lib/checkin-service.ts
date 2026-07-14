import { and, eq } from "drizzle-orm";
import type { BrowserContext } from "playwright";

import {
  checkinAnyRouter,
  getAnyRouterBalance,
  isAuthenticationFailure,
  loginToAnyRouter,
} from "./anyrouter";
import { createBrowserContext } from "./playwright-browser";
import { db } from "./db";
import { accounts, checkinLogs, type Account } from "./db/schema";
import { decrypt, encrypt } from "./encryption";

export type CheckinServiceResult = {
  accountId: number;
  username: string;
  success: boolean;
  message: string;
  balance: number | null;
};

export type BalanceServiceResult = {
  accountId: number;
  success: boolean;
  message: string;
  balance: number | null;
};

const runningAccounts = new Set<number>();

async function refreshSession(account: Account, context: BrowserContext) {
  const login = await loginToAnyRouter(context, account.anyrouterUsername, decrypt(account.anyrouterPassword));
  if (!login.success || !login.data) return login;

  const encryptedSession = encrypt(login.data.sessionCookie);
  db.update(accounts)
    .set({
      sessionCookie: encryptedSession,
      sessionRefreshedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(accounts.id, account.id))
    .run();
  account.sessionCookie = encryptedSession;
  return login;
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
    };
  }

  runningAccounts.add(account.id);
  const context = existingContext ?? (await createBrowserContext());
  let result: CheckinServiceResult;
  try {
    if (!account.sessionCookie) {
      const login = await refreshSession(account, context);
      if (!login.success || !account.sessionCookie) {
        result = {
          accountId: account.id,
          username: account.anyrouterUsername,
          success: false,
          message: `登录失败：${login.message}`,
          balance: account.balance,
        };
        return persistResult(account, result);
      }
    }

    let checkin = await checkinAnyRouter(context, decrypt(account.sessionCookie));
    if (isAuthenticationFailure(checkin.status, { message: checkin.message })) {
      const login = await refreshSession(account, context);
      if (login.success && account.sessionCookie) {
        checkin = await checkinAnyRouter(context, decrypt(account.sessionCookie));
      } else {
        checkin = { success: false, status: login.status, message: `重新登录失败：${login.message}` };
      }
    }

    let balance = account.balance;
    if (checkin.success && account.sessionCookie) {
      const balanceResult = await getAnyRouterBalance(context, decrypt(account.sessionCookie));
      if (balanceResult.success && balanceResult.data) balance = balanceResult.data.balance;
    }

    result = {
      accountId: account.id,
      username: account.anyrouterUsername,
      success: checkin.success,
      message: checkin.message,
      balance,
    };
    return persistResult(account, result);
  } catch (error) {
    result = {
      accountId: account.id,
      username: account.anyrouterUsername,
      success: false,
      message: error instanceof Error ? error.message : "签到发生未知错误",
      balance: account.balance,
    };
    return persistResult(account, result);
  } finally {
    runningAccounts.delete(account.id);
    if (!existingContext) await context.close().catch(() => undefined);
  }
}

function persistResult(account: Account, result: CheckinServiceResult) {
  const now = new Date().toISOString();
  db.transaction((tx) => {
    tx.insert(checkinLogs)
      .values({
        accountId: account.id,
        userId: account.userId,
        success: result.success,
        message: result.message,
        balance: result.balance,
      })
      .run();
    tx.update(accounts)
      .set({
        balance: result.balance,
        lastCheckinAt: result.success ? now : account.lastCheckinAt,
        lastCheckinStatus: result.success ? "success" : "failed",
        updatedAt: now,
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
  const context = await createBrowserContext();
  try {
    const results: CheckinServiceResult[] = [];
    for (const account of accountList) {
      results.push(await checkinAccount(account, context));
    }
    return results;
  } finally {
    await context.close().catch(() => undefined);
  }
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
    if (!account.sessionCookie) {
      const login = await refreshSession(account, context);
      if (!login.success || !account.sessionCookie) {
        return { accountId: account.id, success: false, message: login.message, balance: account.balance };
      }
    }

    let result = await getAnyRouterBalance(context, decrypt(account.sessionCookie));
    if (isAuthenticationFailure(result.status, { message: result.message })) {
      const login = await refreshSession(account, context);
      if (login.success && account.sessionCookie) {
        result = await getAnyRouterBalance(context, decrypt(account.sessionCookie));
      }
    }

    if (!result.success || !result.data) {
      return { accountId: account.id, success: false, message: result.message, balance: account.balance };
    }
    db.update(accounts)
      .set({ balance: result.data.balance, updatedAt: new Date().toISOString() })
      .where(eq(accounts.id, account.id))
      .run();
    return {
      accountId: account.id,
      success: true,
      message: result.message,
      balance: result.data.balance,
    };
  } catch (error) {
    return {
      accountId: account.id,
      success: false,
      message: error instanceof Error ? error.message : "余额刷新失败",
      balance: account.balance,
    };
  } finally {
    if (!existingContext) await context.close().catch(() => undefined);
  }
}
