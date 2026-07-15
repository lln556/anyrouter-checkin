import { desc, eq, sql } from "drizzle-orm";

import { db } from "./db";
import { checkinLogs } from "./db/schema";

type Database = typeof db;

export type AccountCheckinSummary = {
  todayCheckinAt: string | null;
  todayCheckinStatus: "success" | "failed" | null;
  todayCheckinMessage: string | null;
  balanceDelta: number | null;
};

type LogRow = {
  id: number;
  success: boolean;
  message: string | null;
  balance: number | null;
  createdAt: string;
};

function shanghaiDayBounds(now: Date) {
  const day = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Shanghai",
  }).format(now);
  const start = new Date(`${day}T00:00:00+08:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

function isWithinTodayInShanghai(createdAt: string, start: Date, end: Date) {
  const value = new Date(createdAt);
  return value >= start && value < end;
}

function computeBalanceDelta(current: number | null, previous: number | null) {
  if (current === null || previous === null) return null;
  return Number((current - previous).toFixed(6));
}

export function getAccountCheckinSummaries(
  accountIds: number[],
  database: Database = db,
  clock: () => Date = () => new Date(),
) {
  const summaries = new Map<number, AccountCheckinSummary>();
  const uniqueIds = Array.from(new Set(accountIds));
  if (uniqueIds.length === 0) return summaries;

  const { start, end } = shanghaiDayBounds(clock());
  for (const accountId of uniqueIds) {
    const logs = database
      .select({
        id: checkinLogs.id,
        success: checkinLogs.success,
        message: checkinLogs.message,
        balance: checkinLogs.balance,
        createdAt: checkinLogs.createdAt,
      })
      .from(checkinLogs)
      .where(eq(checkinLogs.accountId, accountId))
      .orderBy(desc(sql`datetime(${checkinLogs.createdAt})`), desc(checkinLogs.id))
      .limit(50)
      .all() as LogRow[];

    const latestTodayIndex = logs.findIndex((log) => isWithinTodayInShanghai(log.createdAt, start, end));
    if (latestTodayIndex === -1) {
      summaries.set(accountId, {
        todayCheckinAt: null,
        todayCheckinStatus: null,
        todayCheckinMessage: null,
        balanceDelta: null,
      });
      continue;
    }

    const latest = logs[latestTodayIndex]!;
    const previous = logs.slice(latestTodayIndex + 1).find((log) => log.balance !== null);
    summaries.set(accountId, {
      todayCheckinAt: latest.createdAt,
      todayCheckinStatus: latest.success ? "success" : "failed",
      todayCheckinMessage: latest.message,
      balanceDelta: computeBalanceDelta(latest.balance, previous?.balance ?? null),
    });
  }
  return summaries;
}
