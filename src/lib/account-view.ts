import type { Account } from "./db/schema";
import type { AccountCheckinSummary } from "./checkin-summary";

const emptySummary: AccountCheckinSummary = {
  todayCheckinAt: null,
  todayCheckinStatus: null,
  todayCheckinMessage: null,
  balanceDelta: null,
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
    lastCheckinAt: account.lastCheckinAt,
    lastCheckinStatus: account.lastCheckinStatus,
    todayCheckinAt: summary.todayCheckinAt,
    todayCheckinStatus: summary.todayCheckinStatus,
    todayCheckinMessage: summary.todayCheckinMessage,
    balanceDelta: summary.balanceDelta,
    isActive: account.isActive,
    sessionRefreshedAt: account.sessionRefreshedAt,
    extraData,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}
