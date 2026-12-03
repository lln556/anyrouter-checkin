import cron, { type ScheduledTask } from "node-cron";

import {
  createDailyRetryCoordinator,
  type DailyRetryCoordinator,
  type DailyRetryReconcileReason,
  type DailyRetryRunResult,
  type DailyRetrySnapshot,
} from "./checkin-daily-retry";
import { getEffectiveCronSchedule } from "./checkin-schedule";

const globalForCron = globalThis as unknown as {
  anyrouterCronTask?: ScheduledTask;
  anyrouterCronSignature?: string;
  anyrouterDailyRetryCoordinator?: DailyRetryCoordinator;
};

export type ScheduledCheckinResult = DailyRetryRunResult;

function getProductionCoordinator(): DailyRetryCoordinator {
  if (!globalForCron.anyrouterDailyRetryCoordinator) {
    globalForCron.anyrouterDailyRetryCoordinator = createDailyRetryCoordinator({
      getPolicy: () => getEffectiveCronSchedule().dailyRetry,
      hasPrimaryWindowPassedToday: (now) =>
        getEffectiveCronSchedule().hasPrimaryWindowPassedToday(now),
      listPendingAccountIdsToday: async (now) => {
        const { listUnsucceededActiveAccountsToday } = await import("./checkin-service");
        return listUnsucceededActiveAccountsToday(undefined, now).map((account) => account.id);
      },
      hasFailedCheckinToday: async (now, pendingAccountIds) => {
        const { hasFailedCheckinTodayForAccounts } = await import("./checkin-service");
        return hasFailedCheckinTodayForAccounts(pendingAccountIds, undefined, now);
      },
      checkinAll: async () => (await import("./checkin-service")).checkinAllActiveAccounts(),
      checkinAccountIds: async (accountIds) =>
        (await import("./checkin-service")).checkinActiveAccountsByIds(accountIds),
      notify: async (results) =>
        (await import("./notification-service")).notificationService.notifyScheduled(results),
      clock: () => new Date(),
      logger: console,
    });
  }
  return globalForCron.anyrouterDailyRetryCoordinator;
}

export function runScheduledCheckin() {
  return getProductionCoordinator().runScheduled();
}

export function getDailyRetryState(): DailyRetrySnapshot {
  return getProductionCoordinator().getSnapshot();
}

export async function reconcileDailyRetryIfActive(
  reason: DailyRetryReconcileReason,
): Promise<DailyRetrySnapshot> {
  if (!globalForCron.anyrouterCronTask) {
    return getProductionCoordinator().getSnapshot();
  }
  return getProductionCoordinator().reconcile(reason);
}

export function registerCron({
  force = false,
  reconcile = true,
}: { force?: boolean; reconcile?: boolean } = {}) {
  const { cronExpression: expression, timezone, dailyRetry } = getEffectiveCronSchedule();
  const signature = `${expression}|${timezone}|${dailyRetry.enabled}|${dailyRetry.minMinutes}|${dailyRetry.maxMinutes}`;
  if (!force && globalForCron.anyrouterCronTask && globalForCron.anyrouterCronSignature === signature) {
    return globalForCron.anyrouterCronTask;
  }

  if (!cron.validate(expression)) {
    throw new Error(`Check-in schedule is invalid: ${expression}`);
  }

  if (globalForCron.anyrouterCronTask) {
    void globalForCron.anyrouterCronTask.destroy();
    globalForCron.anyrouterCronTask = undefined;
    globalForCron.anyrouterCronSignature = undefined;
  }

  globalForCron.anyrouterCronTask = cron.schedule(
    expression,
    () => {
      void runScheduledCheckin();
    },
    { timezone },
  );
  globalForCron.anyrouterCronSignature = signature;
  console.log(`[cron] Registered check-in schedule "${expression}" in ${timezone}`);
  if (reconcile) {
    void getProductionCoordinator()
      .reconcile(force ? "reload" : "startup")
      .catch((error) => {
        console.error("[cron] Daily retry reconciliation failed", error);
      });
  }
  return globalForCron.anyrouterCronTask;
}

export function reloadCron() {
  return registerCron({ force: true });
}

export async function reloadCronAndReconcile(): Promise<DailyRetrySnapshot> {
  if (process.env.DISABLE_CRON === "true") {
    return getDailyRetryState();
  }
  registerCron({ force: true, reconcile: false });
  return reconcileDailyRetryIfActive("reload");
}

export function stopCron() {
  if (globalForCron.anyrouterCronTask) {
    void globalForCron.anyrouterCronTask.destroy();
    globalForCron.anyrouterCronTask = undefined;
    globalForCron.anyrouterCronSignature = undefined;
  }
  getProductionCoordinator().cancel();
}
