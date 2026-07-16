import { eq, inArray } from "drizzle-orm";

import { db } from "./db";
import { formatLocalTime } from "./utils";
import { accounts, users } from "./db/schema";
import { createNotificationSettingsRepository } from "./notification-settings";
import {
  deliverWebhook,
  detectWebhookProvider,
  maskWebhookUrl,
  type CheckinNotification,
  type WebhookDeliveryResult,
  type WebhookProvider,
} from "./webhook";
import type { CheckinServiceResult } from "./checkin-service";

type Awaitable<T> = T | Promise<T>;

export interface NotificationUser {
  userId: number;
  username: string;
}

export interface AccountOwner {
  accountId: number;
  userId: number;
  ownerUsername: string;
}

export interface NotificationSetting {
  url: string;
  enabled: boolean;
}

export interface NotificationLogger {
  error: (...args: unknown[]) => void;
}

export interface NotificationServiceDependencies {
  getUser: (userId: number) => Awaitable<NotificationUser | null>;
  getAccountOwners: (accountIds: number[]) => Awaitable<AccountOwner[]>;
  listAdministrators: () => Awaitable<NotificationUser[]>;
  getSetting: (userId: number) => Awaitable<NotificationSetting | null>;
  deliver: (
    url: string,
    notification: CheckinNotification,
  ) => Awaitable<WebhookDeliveryResult>;
  clock: () => Date;
  logger: NotificationLogger;
}

export interface NotificationDispatchSummary {
  owner: WebhookDeliveryResult | null;
  administrators: Array<{ userId: number; delivery: WebhookDeliveryResult }>;
}

const SAFE_FAILURES = {
  setting: "通知配置读取失败",
  delivery: "通知投递失败",
  user: "通知用户映射失败",
  administrators: "管理员列表读取失败",
  owner: "账号所有者映射缺失",
} as const;

function failure(error: string, provider: WebhookProvider = "generic"): WebhookDeliveryResult {
  return { success: false, provider, status: null, error };
}

function resultPayload(
  result: CheckinServiceResult,
  ownerUsername?: string,
): CheckinNotification["results"][number] {
  return {
    accountId: result.accountId,
    username: result.username,
    ...(ownerUsername === undefined ? {} : { ownerUsername }),
    success: result.success,
    status: result.success ? "success" : "failed",
    message: result.message,
    balance: result.balance,
    usedQuota: result.usedQuota,
    income: result.income,
  };
}

const EVENT_META = {
  single: { eventLabel: "用户单账号签到", triggeredBy: "user" },
  user_batch: { eventLabel: "用户批量签到", triggeredBy: "user" },
  scheduled: { eventLabel: "系统定时签到", triggeredBy: "system" },
} as const;

function notification(
  event: Exclude<CheckinNotification["event"], "test">,
  results: CheckinServiceResult[],
  occurredAt: string,
  ownerNames?: Map<number, string>,
): CheckinNotification {
  const meta = EVENT_META[event];
  return {
    schemaVersion: 1,
    event,
    eventLabel: meta.eventLabel,
    triggeredBy: meta.triggeredBy,
    occurredAt,
    timezone: "Asia/Shanghai",
    total: results.length,
    succeeded: results.filter((result) => result.success).length,
    failed: results.filter((result) => !result.success).length,
    results: results.map((result) => resultPayload(result, ownerNames?.get(result.accountId))),
  };
}

function productionDependencies(): NotificationServiceDependencies {
  const repository = createNotificationSettingsRepository();
  return {
    getUser: async (userId) => {
      const user = db
        .select({ userId: users.id, username: users.username })
        .from(users)
        .where(eq(users.id, userId))
        .get();
      return user ?? null;
    },
    getAccountOwners: async (accountIds) => {
      if (accountIds.length === 0) return [];
      return db
        .select({
          accountId: accounts.id,
          userId: accounts.userId,
          username: users.username,
        })
        .from(accounts)
        .innerJoin(users, eq(accounts.userId, users.id))
        .where(inArray(accounts.id, accountIds))
        .all()
        .map((row) => ({ ...row, ownerUsername: row.username }));
    },
    listAdministrators: async () =>
      db
        .select({ userId: users.id, username: users.username })
        .from(users)
        .where(eq(users.role, "admin"))
        .all(),
    getSetting: (userId) => repository.getDecrypted(userId),
    deliver: deliverWebhook,
    clock: () => new Date(),
    logger: console,
  };
}

export function createNotificationService(
  dependencies: NotificationServiceDependencies = productionDependencies(),
) {
  const logFailure = (
    userId: number | null,
    provider: WebhookProvider | null,
    maskedUrl: string | null,
    status: number | null,
    error: string,
  ) => {
    dependencies.logger.error({
      userId,
      provider,
      maskedUrl,
      status,
      error,
    });
  };

  const dispatch = async (
    userId: number,
    payload: CheckinNotification,
  ): Promise<WebhookDeliveryResult | null> => {
    let setting: NotificationSetting | null;
    try {
      setting = await dependencies.getSetting(userId);
    } catch {
      logFailure(userId, null, null, null, SAFE_FAILURES.setting);
      return failure(SAFE_FAILURES.setting);
    }
    if (!setting?.enabled) return null;

    const provider = detectWebhookProvider(setting.url);
    const maskedUrl = maskWebhookUrl(setting.url);
    try {
      const delivery = await dependencies.deliver(setting.url, payload);
      if (!delivery.success) {
        logFailure(userId, delivery.provider, maskedUrl, delivery.status, SAFE_FAILURES.delivery);
      }
      return delivery;
    } catch {
      logFailure(userId, provider, maskedUrl, null, SAFE_FAILURES.delivery);
      return failure(SAFE_FAILURES.delivery, provider);
    }
  };

  const getAdministrators = async () => {
    try {
      return await dependencies.listAdministrators();
    } catch {
      logFailure(null, null, null, null, SAFE_FAILURES.administrators);
      return [];
    }
  };

  const getOwnerName = async (ownerId: number) => {
    try {
      return (await dependencies.getUser(ownerId))?.username ?? "unknown";
    } catch {
      logFailure(ownerId, null, null, null, SAFE_FAILURES.user);
      return "unknown";
    }
  };

  const notifyOwnedResults = async (
    event: "single" | "user_batch",
    ownerId: number,
    results: CheckinServiceResult[],
  ): Promise<NotificationDispatchSummary> => {
    try {
      const occurredAt = formatLocalTime(dependencies.clock());
      const [ownerName, administrators] = await Promise.all([
        getOwnerName(ownerId),
        getAdministrators(),
      ]);
      const ownerPayload = notification(event, results, occurredAt);
      const ownerNames = new Map(results.map((result) => [result.accountId, ownerName]));
      const administratorPayload = notification(event, results, occurredAt, ownerNames);
      const recipients = administrators.filter((administrator) => administrator.userId !== ownerId);
      const [ownerSettled, ...administratorSettled] = await Promise.allSettled([
        dispatch(ownerId, ownerPayload),
        ...recipients.map((administrator) => dispatch(administrator.userId, administratorPayload)),
      ]);
      const owner = ownerSettled.status === "fulfilled"
        ? ownerSettled.value
        : failure(SAFE_FAILURES.delivery);
      const administratorDeliveries = administratorSettled.flatMap((settled, index) => {
        if (settled.status !== "fulfilled" || settled.value === null) return [];
        return [{ userId: recipients[index].userId, delivery: settled.value }];
      });
      return { owner, administrators: administratorDeliveries };
    } catch {
      logFailure(ownerId, null, null, null, SAFE_FAILURES.delivery);
      return { owner: failure(SAFE_FAILURES.delivery), administrators: [] };
    }
  };

  const notifyScheduled = async (
    results: CheckinServiceResult[],
  ): Promise<NotificationDispatchSummary[]> => {
    if (results.length === 0) return [];
    try {
      const occurredAt = formatLocalTime(dependencies.clock());
      let mappings: AccountOwner[] = [];
      try {
        mappings = await dependencies.getAccountOwners(results.map((result) => result.accountId));
      } catch {
        logFailure(null, null, null, null, SAFE_FAILURES.owner);
      }

      const mappingByAccount = new Map(mappings.map((mapping) => [mapping.accountId, mapping]));
      const ownerNames = new Map<number, string>();
      const groups = new Map<number, CheckinServiceResult[]>();
      for (const result of results) {
        const mapping = mappingByAccount.get(result.accountId);
        if (!mapping) {
          ownerNames.set(result.accountId, "unknown");
          logFailure(null, null, null, null, SAFE_FAILURES.owner);
          continue;
        }
        ownerNames.set(result.accountId, mapping.ownerUsername);
        const group = groups.get(mapping.userId) ?? [];
        group.push(result);
        groups.set(mapping.userId, group);
      }

      const administrators = await getAdministrators();
      const administratorIds = new Set(administrators.map((administrator) => administrator.userId));
      const ownerIds = new Set(groups.keys());
      const administratorRecipients = administrators.filter(
        (administrator) => !ownerIds.has(administrator.userId),
      );
      const ownerEntries = Array.from(groups.entries());
      const administratorPayload = notification("scheduled", results, occurredAt, ownerNames);
      const tasks = [
        ...ownerEntries.map(([userId, ownerResults]) =>
          dispatch(
            userId,
            administratorIds.has(userId)
              ? administratorPayload
              : notification("scheduled", ownerResults, occurredAt),
          )),
        ...administratorRecipients.map((administrator) =>
          dispatch(administrator.userId, administratorPayload)),
      ];
      const settled = await Promise.allSettled(tasks);
      const ownerSettled = settled.slice(0, ownerEntries.length);
      const administratorSettled = settled.slice(ownerEntries.length);
      return ownerEntries.map((_, ownerIndex) => ({
        owner: ownerSettled[ownerIndex]?.status === "fulfilled"
          ? ownerSettled[ownerIndex].value
          : failure(SAFE_FAILURES.delivery),
        administrators: administratorSettled.flatMap((delivery, administratorIndex) => {
          if (delivery.status !== "fulfilled" || delivery.value === null) return [];
          return [{
            userId: administratorRecipients[administratorIndex].userId,
            delivery: delivery.value,
          }];
        }),
      }));
    } catch {
      logFailure(null, null, null, null, SAFE_FAILURES.delivery);
      return [];
    }
  };

  return {
    notifySingle: (ownerId: number, result: CheckinServiceResult) =>
      notifyOwnedResults("single", ownerId, [result]),
    notifyUserBatch: (ownerId: number, results: CheckinServiceResult[]) =>
      notifyOwnedResults("user_batch", ownerId, results),
    notifyScheduled,
  };
}

export const notificationService = createNotificationService();
