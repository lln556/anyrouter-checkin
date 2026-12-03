import type { DailyRetryPolicy } from "./checkin-schedule";
import type { CheckinServiceResult } from "./checkin-service";
import { formatLocalTime, shanghaiDayBounds, shanghaiDayKey } from "./utils";

type Awaitable<T> = T | Promise<T>;

export type DailyRetryPhase =
  | { status: "idle" }
  | {
      status: "scheduled";
      day: string;
      scheduledAt: string;
      nextRetryAt: string;
      delayMinutes: number;
      pendingAccountIds: number[];
    }
  | {
      status: "running";
      day: string;
      startedAt: string;
      trigger: "scheduled" | "retry";
    };

export type DailyRetrySnapshot = {
  status: DailyRetryPhase["status"];
  day: string | null;
  nextRetryAt: string | null;
  delayMinutes: number | null;
  pendingAccountCount: number;
};

export type PlannedRetryWindow = {
  day: string;
  delayMinutes: number;
  delayMs: number;
  nextRetryAt: Date;
};

export type DailyRetryRunResult = {
  skipped: boolean;
  results: CheckinServiceResult[];
};

export type DailyRetryReconcileReason = "startup" | "reload" | "manual";

export type DailyRetryTimers<TTimer = unknown> = {
  set: (callback: () => void, delayMs: number) => TTimer;
  clear: (handle: TTimer) => void;
};

export interface DailyRetryCoordinatorDependencies<TTimer = unknown> {
  getPolicy: () => Awaitable<DailyRetryPolicy>;
  hasPrimaryWindowPassedToday: (now: Date) => Awaitable<boolean>;
  listPendingAccountIdsToday: (now: Date) => Awaitable<number[]>;
  hasFailedCheckinToday: (now: Date, pendingAccountIds: number[]) => Awaitable<boolean>;
  checkinAll: () => Promise<CheckinServiceResult[]>;
  checkinAccountIds: (accountIds: number[]) => Promise<CheckinServiceResult[]>;
  notify: (results: CheckinServiceResult[]) => Promise<unknown>;
  clock?: () => Date;
  random?: () => number;
  timers?: DailyRetryTimers<TTimer>;
  logger?: Pick<Console, "log" | "warn" | "error">;
}

export interface DailyRetryCoordinator {
  runScheduled: () => Promise<DailyRetryRunResult>;
  runRetry: (expectedDay?: string) => Promise<DailyRetryRunResult>;
  reconcile: (reason: DailyRetryReconcileReason) => Promise<DailyRetrySnapshot>;
  cancel: () => void;
  getSnapshot: () => DailyRetrySnapshot;
}

const MINUTE_MS = 60_000;
const MIDNIGHT_GUARD_MS = 1_000;

export function computeNextRetryWithinDay(
  now: Date,
  policy: DailyRetryPolicy,
  random: () => number = Math.random,
): PlannedRetryWindow | null {
  const { day, end } = shanghaiDayBounds(now);
  const remainingMs = end.getTime() - now.getTime();
  const maxAllowedMinutes = Math.min(
    policy.maxMinutes,
    Math.floor((remainingMs - MIDNIGHT_GUARD_MS) / MINUTE_MS),
  );
  if (maxAllowedMinutes < policy.minMinutes) {
    return null;
  }

  const rawSample = random();
  const sample = Number.isFinite(rawSample)
    ? Math.min(Math.max(rawSample, 0), 1 - Number.EPSILON)
    : 0;
  const span = maxAllowedMinutes - policy.minMinutes + 1;
  const delayMinutes = policy.minMinutes + Math.floor(sample * span);
  const delayMs = delayMinutes * MINUTE_MS;
  return {
    day,
    delayMinutes,
    delayMs,
    nextRetryAt: new Date(now.getTime() + delayMs),
  };
}

export function createDailyRetryCoordinator<TTimer = unknown>(
  dependencies: DailyRetryCoordinatorDependencies<TTimer>,
): DailyRetryCoordinator {
  const clock = dependencies.clock ?? (() => new Date());
  const random = dependencies.random ?? Math.random;
  const logger = dependencies.logger ?? console;

  let phase: DailyRetryPhase = { status: "idle" };
  let cancelActiveTimer: (() => void) | null = null;
  let cancelVersion = 0;
  let reconcileVersion = 0;

  function isRunning() {
    return phase.status === "running";
  }

  function startTimer(callback: () => void, delayMs: number): () => void {
    if (dependencies.timers) {
      const customTimers = dependencies.timers;
      const handle = customTimers.set(callback, delayMs);
      return () => customTimers.clear(handle);
    }
    const handle = setTimeout(callback, delayMs);
    handle.unref?.();
    return () => clearTimeout(handle);
  }

  function clearScheduledTimer() {
    if (cancelActiveTimer !== null) {
      const clear = cancelActiveTimer;
      cancelActiveTimer = null;
      clear();
    }
  }

  function resetToIdle() {
    clearScheduledTimer();
    phase = { status: "idle" };
  }

  function getSnapshot(): DailyRetrySnapshot {
    if (phase.status === "scheduled") {
      return {
        status: "scheduled",
        day: phase.day,
        nextRetryAt: phase.nextRetryAt,
        delayMinutes: phase.delayMinutes,
        pendingAccountCount: phase.pendingAccountIds.length,
      };
    }
    if (phase.status === "running") {
      return {
        status: "running",
        day: phase.day,
        nextRetryAt: null,
        delayMinutes: null,
        pendingAccountCount: 0,
      };
    }
    return {
      status: "idle",
      day: null,
      nextRetryAt: null,
      delayMinutes: null,
      pendingAccountCount: 0,
    };
  }

  function armRetry(now: Date, policy: DailyRetryPolicy, pendingIds: number[]) {
    clearScheduledTimer();
    const planned = computeNextRetryWithinDay(now, policy, random);
    if (!planned) {
      phase = { status: "idle" };
      logger.log(
        `[cron] Skipping daily retry for ${pendingIds.length} pending account(s): remaining window is shorter than ${policy.minMinutes}m`,
      );
      return;
    }

    phase = {
      status: "scheduled",
      day: planned.day,
      scheduledAt: now.toISOString(),
      nextRetryAt: planned.nextRetryAt.toISOString(),
      delayMinutes: planned.delayMinutes,
      pendingAccountIds: [...pendingIds],
    };
    try {
      const pendingSnapshot = [...pendingIds];
      cancelActiveTimer = startTimer(() => {
        void executeRetry(planned.day, policy, pendingSnapshot).catch(() => undefined);
      }, planned.delayMs);
    } catch (error) {
      cancelActiveTimer = null;
      phase = { status: "idle" };
      throw error;
    }

    logger.log(
      `[cron] Scheduled daily retry in ${planned.delayMinutes}m at ${formatLocalTime(planned.nextRetryAt)} ` +
        `for ${pendingIds.length} pending account(s)`,
    );
  }

  async function scheduleAfterRun(expectedCancelVersion: number) {
    const now = clock();
    const policy = await dependencies.getPolicy();
    if (isRunning() || expectedCancelVersion !== cancelVersion) return;
    if (!policy.enabled) {
      resetToIdle();
      return;
    }
    const pendingIds = await dependencies.listPendingAccountIdsToday(now);
    if (isRunning() || expectedCancelVersion !== cancelVersion) return;
    if (pendingIds.length === 0) {
      resetToIdle();
      return;
    }
    armRetry(now, policy, pendingIds);
  }

  async function runScheduled(): Promise<DailyRetryRunResult> {
    if (phase.status === "running") {
      logger.warn("[cron] Check-in is already running; duplicate trigger skipped");
      return { skipped: true, results: [] };
    }

    const myCancelVersion = ++cancelVersion;
    reconcileVersion += 1;
    clearScheduledTimer();

    const startedAt = clock();
    phase = {
      status: "running",
      day: shanghaiDayKey(startedAt),
      startedAt: startedAt.toISOString(),
      trigger: "scheduled",
    };

    try {
      logger.log(`[cron] Starting scheduled check-in at ${formatLocalTime(startedAt)}`);
      const results = await dependencies.checkinAll();
      try {
        await dependencies.notify(results);
      } catch {
        logger.error("[cron] Scheduled notifications failed");
      }
      const succeeded = results.filter((result) => result.success).length;
      logger.log(
        `[cron] Finished in ${clock().getTime() - startedAt.getTime()}ms: ` +
          `${succeeded}/${results.length} succeeded`,
      );
      return { skipped: false, results };
    } catch (error) {
      logger.error("[cron] Scheduled check-in failed", error);
      throw error;
    } finally {
      phase = { status: "idle" };
      if (myCancelVersion === cancelVersion) {
        try {
          await scheduleAfterRun(myCancelVersion);
        } catch (error) {
          logger.error("[cron] Failed to schedule daily retry", error);
        }
      }
    }
  }

  async function executeRetry(
    expectedDay?: string,
    fallbackPolicy?: DailyRetryPolicy,
    fallbackPendingIds: number[] = [],
  ): Promise<DailyRetryRunResult> {
    if (phase.status === "running") {
      logger.warn("[cron] Check-in is already running; daily retry trigger skipped");
      return { skipped: true, results: [] };
    }

    const myCancelVersion = ++cancelVersion;
    reconcileVersion += 1;
    clearScheduledTimer();
    if (phase.status === "scheduled") {
      phase = { status: "idle" };
    }

    const now = clock();
    const today = shanghaiDayKey(now);
    if (expectedDay !== undefined && expectedDay !== today) {
      logger.log(`[cron] Discarding stale daily retry timer for ${expectedDay} on ${today}`);
      return { skipped: true, results: [] };
    }

    let loadedPolicy: DailyRetryPolicy | undefined = fallbackPolicy;
    let pendingIds: number[] = [];
    try {
      loadedPolicy = await dependencies.getPolicy();
      if (isRunning() || myCancelVersion !== cancelVersion) {
        return { skipped: true, results: [] };
      }
      if (!loadedPolicy.enabled) {
        resetToIdle();
        return { skipped: true, results: [] };
      }

      pendingIds = await dependencies.listPendingAccountIdsToday(now);
      if (isRunning() || myCancelVersion !== cancelVersion) {
        return { skipped: true, results: [] };
      }
    } catch (error) {
      logger.error("[cron] Daily retry pre-check failed", error);
      if (!isRunning() && myCancelVersion === cancelVersion && loadedPolicy?.enabled) {
        try {
          armRetry(clock(), loadedPolicy, fallbackPendingIds);
        } catch (armError) {
          logger.error("[cron] Failed to re-arm daily retry after pre-check error", armError);
        }
      }
      throw error;
    }

    if (pendingIds.length === 0) {
      resetToIdle();
      return { skipped: false, results: [] };
    }

    clearScheduledTimer();
    const startedAt = clock();
    phase = {
      status: "running",
      day: shanghaiDayKey(startedAt),
      startedAt: startedAt.toISOString(),
      trigger: "retry",
    };

    try {
      logger.log(
        `[cron] Starting daily retry for ${pendingIds.length} account(s) at ${formatLocalTime(startedAt)}`,
      );
      const results = await dependencies.checkinAccountIds(pendingIds);
      if (results.length > 0) {
        try {
          await dependencies.notify(results);
        } catch {
          logger.error("[cron] Retry notifications failed");
        }
      }
      const succeeded = results.filter((result) => result.success).length;
      logger.log(
        `[cron] Daily retry finished in ${clock().getTime() - startedAt.getTime()}ms: ` +
          `${succeeded}/${results.length} succeeded`,
      );
      return { skipped: false, results };
    } catch (error) {
      logger.error("[cron] Daily retry failed", error);
      throw error;
    } finally {
      phase = { status: "idle" };
      if (myCancelVersion === cancelVersion) {
        try {
          await scheduleAfterRun(myCancelVersion);
        } catch (error) {
          logger.error("[cron] Failed to schedule next daily retry", error);
        }
      }
    }
  }

  function runRetry(expectedDay?: string): Promise<DailyRetryRunResult> {
    return executeRetry(expectedDay);
  }

  async function reconcile(reason: DailyRetryReconcileReason): Promise<DailyRetrySnapshot> {
    if (phase.status === "running") {
      return getSnapshot();
    }

    if (reason === "reload") {
      cancelVersion += 1;
      resetToIdle();
    }
    const myReconcileVersion = ++reconcileVersion;
    const now = clock();
    const today = shanghaiDayKey(now);

    const policy = await dependencies.getPolicy();
    if (isRunning() || myReconcileVersion !== reconcileVersion) {
      return getSnapshot();
    }
    if (!policy.enabled) {
      resetToIdle();
      return getSnapshot();
    }

    const pendingIds = await dependencies.listPendingAccountIdsToday(now);
    if (isRunning() || myReconcileVersion !== reconcileVersion) {
      return getSnapshot();
    }
    if (pendingIds.length === 0) {
      resetToIdle();
      return getSnapshot();
    }

    if (reason === "manual") {
      if (phase.status === "scheduled" && phase.day === today) {
        phase = { ...phase, pendingAccountIds: [...pendingIds] };
        return getSnapshot();
      }
      armRetry(now, policy, pendingIds);
      return getSnapshot();
    }

    if (reason === "startup") {
      if (phase.status === "scheduled" && phase.day === today) {
        phase = { ...phase, pendingAccountIds: [...pendingIds] };
        return getSnapshot();
      }
      if (phase.status === "scheduled") {
        resetToIdle();
      }
    }

    const shouldArm =
      (await dependencies.hasFailedCheckinToday(now, pendingIds)) ||
      (await dependencies.hasPrimaryWindowPassedToday(now));
    if (isRunning() || myReconcileVersion !== reconcileVersion) {
      return getSnapshot();
    }
    if (shouldArm) {
      armRetry(now, policy, pendingIds);
    }
    return getSnapshot();
  }

  function cancel() {
    cancelVersion += 1;
    reconcileVersion += 1;
    clearScheduledTimer();
    if (phase.status === "scheduled") {
      phase = { status: "idle" };
    }
  }

  return {
    runScheduled,
    runRetry,
    reconcile,
    cancel,
    getSnapshot,
  };
}
