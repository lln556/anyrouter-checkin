import { desc, inArray } from "drizzle-orm";

import { db } from "./db";
import { checkinLogs } from "./db/schema";
import { normalizeUtcTimestamp, parseUtcTimestamp } from "./utils";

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
  accountId: number;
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
  const value = parseUtcTimestamp(createdAt);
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
  }).format(typeof value === "string" ? parseUtcTimestamp(value) : value);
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
  const logs = database
    .select({
      id: checkinLogs.id,
      accountId: checkinLogs.accountId,
      success: checkinLogs.success,
      message: checkinLogs.message,
      income: checkinLogs.income,
      createdAt: checkinLogs.createdAt,
    })
    .from(checkinLogs)
    .where(inArray(checkinLogs.accountId, uniqueSources.map((source) => source.id)))
    .orderBy(desc(checkinLogs.createdAt), desc(checkinLogs.id))
    .all() as LogRow[];
  const logsByAccount = new Map<number, LogRow[]>();
  for (const log of logs) {
    const accountLogs = logsByAccount.get(log.accountId) ?? [];
    accountLogs.push(log);
    logsByAccount.set(log.accountId, accountLogs);
  }

  for (const source of uniqueSources) {
    const accountId = source.id;
    const accountLogs = logsByAccount.get(accountId) ?? [];
    const totalCheckinIncome = roundMoney(
      accountLogs.reduce(
        (total, log) => total + (log.success ? log.income ?? 0 : 0),
        0,
      ),
    );
    const calendarByDay = new Map<string, CheckinCalendarDay>();

    for (const log of accountLogs.slice().reverse()) {
      const day = shanghaiDayKey(log.createdAt);
      const existing = calendarByDay.get(day);
      if (log.success) {
        calendarByDay.set(day, {
          date: day,
          status: "success",
          income: roundMoney((existing?.income ?? 0) + (log.income ?? 0)),
        });
      } else if (!existing || existing.status !== "success") {
        calendarByDay.set(day, { date: day, status: "failed", income: null });
      }
    }

    const calendar = Array.from(calendarByDay.values()).sort((left, right) =>
      left.date.localeCompare(right.date));
    const firstCalendarDay = calendar.at(0)?.date;
    const latestTodayIndex = accountLogs.findIndex((log) =>
      isWithinTodayInShanghai(log.createdAt, start, end));
    if (latestTodayIndex === -1) {
      summaries.set(accountId, {
        todayCheckinAt: null,
        todayCheckinStatus: null,
        todayCheckinMessage: null,
        todayCheckinIncome: null,
        totalCheckinIncome,
        checkinCalendar: calendar,
        checkinCalendarStartMonth: firstCalendarDay
          ? monthKey(firstCalendarDay)
          : monthKey(shanghaiDayKey(clock())),
        checkinCalendarEndMonth: monthKey(shanghaiDayKey(clock())),
      });
      continue;
    }

    const todayLogs = accountLogs.filter((log) =>
      isWithinTodayInShanghai(log.createdAt, start, end));
    const latestSuccess = todayLogs.find((log) => log.success);
    const representative = latestSuccess ?? todayLogs[0]!;
    const todaySuccesses = todayLogs.filter((log) => log.success);
    const todayIncome = roundMoney(
      todaySuccesses.reduce((total, log) => total + (log.income ?? 0), 0),
    );

    summaries.set(accountId, {
      todayCheckinAt: normalizeUtcTimestamp(representative.createdAt),
      todayCheckinStatus: latestSuccess ? "success" : "failed",
      todayCheckinMessage: representative.message,
      todayCheckinIncome: todaySuccesses.length > 0 ? todayIncome : null,
      totalCheckinIncome,
      checkinCalendar: calendar,
      checkinCalendarStartMonth: firstCalendarDay
        ? monthKey(firstCalendarDay)
        : monthKey(shanghaiDayKey(clock())),
      checkinCalendarEndMonth: monthKey(shanghaiDayKey(clock())),
    });
  }
  return summaries;
}
