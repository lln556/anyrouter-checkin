import cron, { type ScheduledTask } from "node-cron";

import { getEffectiveCronSchedule } from "./checkin-schedule";
import type { CheckinServiceResult } from "./checkin-service";
import { formatLocalTime } from "./utils";

const globalForCron = globalThis as unknown as {
  anyrouterCronTask?: ScheduledTask;
  anyrouterCronSignature?: string;
  anyrouterCronRunning?: boolean;
};

export type ScheduledCheckinResult = {
  skipped: boolean;
  results: CheckinServiceResult[];
};

export interface ScheduledCheckinRunnerDependencies {
  checkinAll: () => Promise<CheckinServiceResult[]>;
  notify: (results: CheckinServiceResult[]) => Promise<unknown>;
  clock: () => Date;
  logger: Pick<Console, "log" | "warn" | "error">;
  state: { running: boolean };
}

export function createScheduledCheckinRunner(dependencies: ScheduledCheckinRunnerDependencies) {
  return async (): Promise<ScheduledCheckinResult> => {
    if (dependencies.state.running) {
      dependencies.logger.warn("[cron] Check-in is already running; duplicate trigger skipped");
      return { skipped: true, results: [] };
    }

    dependencies.state.running = true;
    const startedAt = dependencies.clock().getTime();
    try {
      dependencies.logger.log(
        `[cron] Starting scheduled check-in at ${formatLocalTime(dependencies.clock())}`,
      );
      const results = await dependencies.checkinAll();
      try {
        await dependencies.notify(results);
      } catch {
        dependencies.logger.error("[cron] Scheduled notifications failed");
      }
      const succeeded = results.filter((result) => result.success).length;
      dependencies.logger.log(
        `[cron] Finished in ${dependencies.clock().getTime() - startedAt}ms: ` +
          `${succeeded}/${results.length} succeeded`,
      );
      return { skipped: false, results };
    } catch (error) {
      dependencies.logger.error("[cron] Scheduled check-in failed", error);
      throw error;
    } finally {
      dependencies.state.running = false;
    }
  };
}

const productionState = {
  get running() {
    return Boolean(globalForCron.anyrouterCronRunning);
  },
  set running(value: boolean) {
    globalForCron.anyrouterCronRunning = value;
  },
};

const productionRunner = createScheduledCheckinRunner({
  checkinAll: async () => (await import("./checkin-service")).checkinAllActiveAccounts(),
  notify: async (results) =>
    (await import("./notification-service")).notificationService.notifyScheduled(results),
  clock: () => new Date(),
  logger: console,
  state: productionState,
});

export function runScheduledCheckin() {
  return productionRunner();
}

export function registerCron({ force = false }: { force?: boolean } = {}) {
  const { cronExpression: expression, timezone } = getEffectiveCronSchedule();
  const signature = `${expression}|${timezone}`;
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
  return globalForCron.anyrouterCronTask;
}

export function reloadCron() {
  return registerCron({ force: true });
}
