import { and, desc, eq, sql } from "drizzle-orm";

import { db } from "./db";
import { accounts, checkinLogs } from "./db/schema";
import { normalizeUtcTimestamp } from "./utils";

type Database = typeof db;

function shanghaiDayBounds(clock: Date) {
  const day = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Shanghai",
  }).format(clock);
  const start = new Date(`${day}T00:00:00+08:00`);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

function roundMoney(value: number) {
  return Number(value.toFixed(6));
}

export function getDashboardSnapshot(
  userId: number,
  database: Database = db,
  clock: () => Date = () => new Date(),
) {
  const accountRows = database
    .select({
      id: accounts.id,
      isActive: accounts.isActive,
      balance: accounts.balance,
      usedQuota: accounts.usedQuota,
    })
    .from(accounts)
    .where(eq(accounts.userId, userId))
    .all();
  const { start, end } = shanghaiDayBounds(clock());
  const todayCondition = and(
    eq(checkinLogs.userId, userId),
    sql`datetime(${checkinLogs.createdAt}) >= datetime(${start.toISOString()})`,
    sql`datetime(${checkinLogs.createdAt}) < datetime(${end.toISOString()})`,
  );
  const todayLogs = database
    .select({ accountId: checkinLogs.accountId, success: checkinLogs.success })
    .from(checkinLogs)
    .where(todayCondition)
    .all();
  const totalIncome = Number(
    database
      .select({ value: sql<number>`coalesce(sum(${checkinLogs.income}), 0)` })
      .from(checkinLogs)
      .where(and(eq(checkinLogs.userId, userId), eq(checkinLogs.success, true)))
      .get()?.value ?? 0,
  );
  const recentLogs = database
    .select({
      id: checkinLogs.id,
      accountId: checkinLogs.accountId,
      username: accounts.anyrouterUsername,
      success: checkinLogs.success,
      message: checkinLogs.message,
      balance: checkinLogs.balance,
      usedQuota: checkinLogs.usedQuota,
      income: checkinLogs.income,
      createdAt: checkinLogs.createdAt,
    })
    .from(checkinLogs)
    .innerJoin(accounts, eq(checkinLogs.accountId, accounts.id))
    .where(eq(checkinLogs.userId, userId))
    .orderBy(desc(checkinLogs.createdAt), desc(checkinLogs.id))
    .limit(10)
    .all()
    .map((log) => ({
      ...log,
      createdAt: normalizeUtcTimestamp(log.createdAt) ?? log.createdAt,
    }));

  return {
    stats: {
      activeAccounts: accountRows.filter((account) => account.isActive).length,
      todaySuccesses: new Set(
        todayLogs.filter((log) => log.success).map((log) => log.accountId),
      ).size,
      totalBalance: roundMoney(
        accountRows.reduce((total, account) => total + (account.balance ?? 0), 0),
      ),
      totalIncome: roundMoney(totalIncome),
      totalUsedQuota: roundMoney(
        accountRows.reduce((total, account) => total + (account.usedQuota ?? 0), 0),
      ),
    },
    todayRan: todayLogs.length > 0,
    recentLogs,
  };
}
