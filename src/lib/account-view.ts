import type { Account } from "./db/schema";

export function toAccountView(account: Account) {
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
    isActive: account.isActive,
    sessionRefreshedAt: account.sessionRefreshedAt,
    extraData,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}
