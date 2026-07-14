import cron, { type ScheduledTask } from "node-cron";

import { checkinAllActiveAccounts, type CheckinServiceResult } from "./checkin-service";

const globalForCron = globalThis as unknown as {
  anyrouterCronTask?: ScheduledTask;
  anyrouterCronRunning?: boolean;
};

export type ScheduledCheckinResult = {
  skipped: boolean;
  results: CheckinServiceResult[];
};

export async function runScheduledCheckin(): Promise<ScheduledCheckinResult> {
  if (globalForCron.anyrouterCronRunning) {
    console.warn("[cron] Check-in is already running; duplicate trigger skipped");
    return { skipped: true, results: [] };
  }

  globalForCron.anyrouterCronRunning = true;
  const startedAt = Date.now();
  try {
    console.log(`[cron] Starting scheduled check-in at ${new Date().toISOString()}`);
    const results = await checkinAllActiveAccounts();
    const succeeded = results.filter((result) => result.success).length;
    console.log(
      `[cron] Finished in ${Date.now() - startedAt}ms: ${succeeded}/${results.length} succeeded`,
    );
    return { skipped: false, results };
  } catch (error) {
    console.error("[cron] Scheduled check-in failed", error);
    throw error;
  } finally {
    globalForCron.anyrouterCronRunning = false;
  }
}

export function registerCron() {
  if (globalForCron.anyrouterCronTask) return globalForCron.anyrouterCronTask;

  const expression = process.env.CRON_SCHEDULE ?? "5 0 * * *";
  const timezone = process.env.CRON_TIMEZONE ?? "Asia/Shanghai";
  if (!cron.validate(expression)) {
    throw new Error(`CRON_SCHEDULE is invalid: ${expression}`);
  }

  globalForCron.anyrouterCronTask = cron.schedule(
    expression,
    () => {
      void runScheduledCheckin();
    },
    { timezone },
  );
  console.log(`[cron] Registered check-in schedule "${expression}" in ${timezone}`);
  return globalForCron.anyrouterCronTask;
}
