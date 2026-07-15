import type { Account } from "./db/schema";
import type { AccountCheckinSummary } from "./checkin-summary";
import { normalizeUtcTimestamp } from "./utils";

const emptySummary: AccountCheckinSummary = {
  todayCheckinAt: null,
  todayCheckinStatus: null,
  todayCheckinMessage: null,
  todayCheckinIncome: null,
  totalCheckinIncome: 0,
  checkinCalendar: [],
  checkinCalendarStartMonth: null,
  checkinCalendarEndMonth: null,
};

export function toAccountView(account: Account, summary: AccountCheckinSummary = emptySummary) {
  let extraData: unknown = null;
  if (account.extraData) {
    try {
      extraData = JSON.parse(account.extraData);
    } catch {
      extraData = null;
    }
  }
  return {
    id: account.id,
    username: account.anyrouterUsername,
    apiUser: account.apiUser,
    balance: account.balance,
    usedQuota: account.usedQuota,
    lastCheckinAt: normalizeUtcTimestamp(account.lastCheckinAt),
    lastCheckinStatus: account.lastCheckinStatus,
    todayCheckinAt: summary.todayCheckinAt,
    todayCheckinStatus: summary.todayCheckinStatus,
    todayCheckinMessage: summary.todayCheckinMessage,
    todayCheckinIncome: summary.todayCheckinIncome,
    totalCheckinIncome: summary.totalCheckinIncome,
    checkinCalendar: summary.checkinCalendar,
    checkinCalendarStartMonth: summary.checkinCalendarStartMonth,
    checkinCalendarEndMonth: summary.checkinCalendarEndMonth,
    isActive: account.isActive,
    sessionRefreshedAt: normalizeUtcTimestamp(account.sessionRefreshedAt),
    extraData,
    createdAt: normalizeUtcTimestamp(account.createdAt),
    updatedAt: account.updatedAt,
  };
}
