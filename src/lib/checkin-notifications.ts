import {
  checkinAccount,
  checkinAccountsForUser,
  type CheckinServiceResult,
} from "./checkin-service";
import type { Account } from "./db/schema";
import {
  notificationService,
  type NotificationDispatchSummary,
} from "./notification-service";

type Awaitable<T> = T | Promise<T>;

export interface CheckinNotificationDependencies {
  checkinAccount: (account: Account) => Awaitable<CheckinServiceResult>;
  checkinAccountsForUser: (userId: number) => Awaitable<CheckinServiceResult[]>;
  notifySingle: (
    ownerId: number,
    result: CheckinServiceResult,
  ) => Awaitable<NotificationDispatchSummary>;
  notifyUserBatch: (
    ownerId: number,
    results: CheckinServiceResult[],
  ) => Awaitable<NotificationDispatchSummary>;
  onAfterCheckin?: () => Awaitable<void>;
}

export function createCheckinNotifications(dependencies: CheckinNotificationDependencies) {
  const ownerDelivery = async (
    notify: () => Awaitable<NotificationDispatchSummary>,
  ) => {
    try {
      return (await notify()).owner;
    } catch {
      return null;
    }
  };

  const runAfterCheckin = async () => {
    if (!dependencies.onAfterCheckin) return;
    try {
      await dependencies.onAfterCheckin();
    } catch {
      return;
    }
  };

  return {
    async single(account: Account) {
      const result = await dependencies.checkinAccount(account);
      const notification = await ownerDelivery(() =>
        dependencies.notifySingle(account.userId, result));
      await runAfterCheckin();
      return { result, notification };
    },
    async userBatch(userId: number) {
      const results = await dependencies.checkinAccountsForUser(userId);
      const notification = await ownerDelivery(() =>
        dependencies.notifyUserBatch(userId, results));
      await runAfterCheckin();
      return { results, notification };
    },
  };
}

export const checkinNotifications = createCheckinNotifications({
  checkinAccount,
  checkinAccountsForUser,
  notifySingle: notificationService.notifySingle,
  notifyUserBatch: notificationService.notifyUserBatch,
  onAfterCheckin: async () => {
    await (await import("./cron")).reconcileDailyRetryIfActive("manual");
  },
});
