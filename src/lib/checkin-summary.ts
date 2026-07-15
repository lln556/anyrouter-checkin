import { desc, eq, sql } from "drizzle-orm";

import { db } from "./db";
import { checkinLogs } from "./db/schema";

type Database = typeof db;

export type AccountCheckinSummary = {
  todayCheckinAt: string | null;
  todayCheckinStatus: "success" | "failed" | null;
  todayCheckinMessage: string | null;
  todayCheckinIncome: number | null;
  totalCheckinIncome: number;
  checkinCalendar: CheckinCalendarDay[];
  checkinCalendarStartMonth: string | null;
  checkinCalendarEndMonth: string | null;
};

export type CheckinCalendarDay = {
  date: string;
  status: "success" | "failed" | null;
  income: number | null;
};

type AccountSummarySource = {
  id: number;
  extraData?: string | null;
};

type LogRow = {
  id: number;
  success: boolean;
  message: string | null;
  income: number | null;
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

function normalizeSources(sources: Array<number | AccountSummarySource>) {
  const unique = new Map<number, AccountSummarySource>();
  for (const source of sources) {
    const normalized = typeof source === "number" ? { id: source } : source;
    if (!unique.has(normalized.id)) unique.set(normalized.id, normalized);
  }
  return Array.from(unique.values());
}

function shanghaiDayKey(value: Date | string) {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Shanghai",
  }).format(typeof value === "string" ? new Date(value) : value);
}

function roundMoney(value: number) {
  return Number(value.toFixed(6));
}

function monthKey(day: string) {
  return day.slice(0, 7);
}

export function getAccountCheckinSummaries(
  sources: Array<number | AccountSummarySource>,
  database: Database = db,
  clock: () => Date = () => new Date(),
) {
  const summaries = new Map<number, AccountCheckinSummary>();
  const uniqueSources = normalizeSources(sources);
  if (uniqueSources.length === 0) return summaries;

  const { start, end } = shanghaiDayBounds(clock());
  for (const source of uniqueSources) {
    const accountId = source.id;
    const logs = database
      .select({
        id: checkinLogs.id,
        success: checkinLogs.success,
        message: checkinLogs.message,
        income: checkinLogs.income,
        createdAt: checkinLogs.createdAt,
      })
      .from(checkinLogs)
      .where(eq(checkinLogs.accountId, accountId))
      .orderBy(desc(sql`datetime(${checkinLogs.createdAt})`), desc(checkinLogs.id))
      .limit(180)
      .all() as LogRow[];

    const totalCheckinIncome = roundMoney(
      Number(
        database
          .select({ value: sql<number>`coalesce(sum(${checkinLogs.income}), 0)` })
          .from(checkinLogs)
          .where(sql`${checkinLogs.accountId} = ${accountId} and ${checkinLogs.success} = 1`)
          .get()?.value ?? 0,
      ),
    );
    const calendarByDay = new Map<string, CheckinCalendarDay>();

    for (const log of logs.slice().reverse()) {
      const day = shanghaiDayKey(log.createdAt);
      calendarByDay.set(day, {
        date: day,
        status: log.success ? "success" : "failed",
        income: log.success ? log.income : null,
      });
    }

    const latestTodayIndex = logs.findIndex((log) => isWithinTodayInShanghai(log.createdAt, start, end));
    if (latestTodayIndex === -1) {
      summaries.set(accountId, {
        todayCheckinAt: null,
        todayCheckinStatus: null,
        todayCheckinMessage: null,
        todayCheckinIncome: null,
        totalCheckinIncome,
        checkinCalendar: Array.from(calendarByDay.values()),
        checkinCalendarStartMonth: Array.from(calendarByDay.keys()).at(0)
          ? monthKey(Array.from(calendarByDay.keys()).at(0)!)
          : monthKey(shanghaiDayKey(clock())),
        checkinCalendarEndMonth: monthKey(shanghaiDayKey(clock())),
      });
      continue;
    }

    const latest = logs[latestTodayIndex]!;
    const todayIncome = roundMoney(
      logs
        .filter((log) => log.success && isWithinTodayInShanghai(log.createdAt, start, end))
        .reduce((total, log) => total + (log.income ?? 0), 0),
    );

    summaries.set(accountId, {
      todayCheckinAt: latest.createdAt,
      todayCheckinStatus: latest.success ? "success" : "failed",
      todayCheckinMessage: latest.message,
      todayCheckinIncome: todayIncome || null,
      totalCheckinIncome,
      checkinCalendar: Array.from(calendarByDay.values()),
      checkinCalendarStartMonth: Array.from(calendarByDay.keys()).at(0)
        ? monthKey(Array.from(calendarByDay.keys()).at(0)!)
        : monthKey(shanghaiDayKey(clock())),
      checkinCalendarEndMonth: monthKey(shanghaiDayKey(clock())),
    });
  }
  return summaries;
}
