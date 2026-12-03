import { eq } from "drizzle-orm";
import { z } from "zod";

import type { AuthUser } from "./auth";
import type { DailyRetrySnapshot } from "./checkin-daily-retry";
import { db } from "./db";
import { systemSettings } from "./db/schema";
import { shanghaiDayKey } from "./utils";

type Awaitable<T> = T | Promise<T>;
type Authenticate = (request: Request) => Awaitable<AuthUser | null>;

const SCHEDULE_SETTING_KEY = "checkin_schedule";
const DEFAULT_TIMEZONE = "Asia/Shanghai";
const DEFAULT_DAILY_TIME = "00:05";
const DAILY_RETRY_MIN_MINUTES = 1;
const DAILY_RETRY_MAX_MINUTES = 720;
const DAILY_CRON_PATTERN = /^\s*(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*\s*$/;

export type DailyRetryPolicy = {
  enabled: boolean;
  minMinutes: number;
  maxMinutes: number;
};

export const DEFAULT_DAILY_RETRY_POLICY: DailyRetryPolicy = {
  enabled: true,
  minMinutes: 30,
  maxMinutes: 120,
};

export type CheckinSchedule =
  | {
      mode: "daily";
      time: string;
      timezone: string;
      cronExpression: string;
      dailyRetry: DailyRetryPolicy;
    }
  | {
      mode: "interval";
      intervalHours: number;
      timezone: string;
      cronExpression: string;
      dailyRetry: DailyRetryPolicy;
    };

export type CheckinScheduleView = CheckinSchedule & {
  source?: "database" | "default";
};

export interface CheckinScheduleRepository {
  getSchedule(): CheckinSchedule | null;
  setSchedule(schedule: CheckinSchedule): void;
}

const dailyRetryInputSchema = z
  .object({
    enabled: z.boolean().optional(),
    minMinutes: z.number().optional(),
    maxMinutes: z.number().optional(),
  })
  .optional();

const scheduleSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("daily"),
    time: z.string(),
    timezone: z.string().optional(),
    dailyRetry: dailyRetryInputSchema,
  }),
  z.object({
    mode: z.literal("interval"),
    intervalHours: z.number().int(),
    timezone: z.string().optional(),
    dailyRetry: dailyRetryInputSchema,
  }),
]);

function response(data: unknown, status = 200) {
  return Response.json(data, { status });
}

function errorResponse(message: string, status: number) {
  return response({ error: message }, status);
}

async function parseJson(request: Request) {
  try {
    return { ok: true as const, value: await request.json() };
  } catch {
    return { ok: false as const, response: errorResponse("请求内容不是有效的 JSON", 400) };
  }
}

async function requireAdmin(authenticate: Authenticate, request: Request) {
  const user = await authenticate(request);
  if (!user) return { ok: false as const, response: errorResponse("未登录", 401) };
  if (user.role !== "admin") return { ok: false as const, response: errorResponse("无权访问", 403) };
  return { ok: true as const, user };
}

function parseDailyTime(time: string) {
  if (!/^\d{2}:\d{2}$/.test(time)) {
    throw new Error("定时任务时间格式必须是 HH:mm");
  }
  const [hourText, minuteText] = time.split(":");
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (hour > 23 || minute > 59) {
    throw new Error("定时任务时间超出范围");
  }
  return { hour, minute };
}

function normalizeTimezone(value: string | undefined) {
  if (!value) return DEFAULT_TIMEZONE;
  if (value !== DEFAULT_TIMEZONE) throw new Error("定时任务暂只支持 Asia/Shanghai 时区");
  return value;
}

function normalizeDailyRetryPolicy(
  value: { enabled?: boolean; minMinutes?: number; maxMinutes?: number } | undefined,
): DailyRetryPolicy {
  const enabled = value?.enabled ?? DEFAULT_DAILY_RETRY_POLICY.enabled;
  const minMinutes = value?.minMinutes ?? DEFAULT_DAILY_RETRY_POLICY.minMinutes;
  const maxMinutes = value?.maxMinutes ?? DEFAULT_DAILY_RETRY_POLICY.maxMinutes;
  if (
    !Number.isInteger(minMinutes) ||
    !Number.isInteger(maxMinutes) ||
    minMinutes < DAILY_RETRY_MIN_MINUTES ||
    maxMinutes > DAILY_RETRY_MAX_MINUTES ||
    minMinutes > maxMinutes
  ) {
    throw new Error("定时任务重试等待范围无效，需在 1 到 720 分钟之间且最小值不大于最大值");
  }
  return { enabled, minMinutes, maxMinutes };
}

export function normalizeCheckinSchedule(value: unknown): CheckinSchedule {
  const parsed = scheduleSchema.safeParse(value);
  if (!parsed.success) throw new Error("定时任务设置无效");

  const timezone = normalizeTimezone(parsed.data.timezone);
  const dailyRetry = normalizeDailyRetryPolicy(parsed.data.dailyRetry);
  if (parsed.data.mode === "daily") {
    const { hour, minute } = parseDailyTime(parsed.data.time);
    return {
      mode: "daily",
      time: parsed.data.time,
      timezone,
      cronExpression: `${minute} ${hour} * * *`,
      dailyRetry,
    };
  }

  if (parsed.data.intervalHours < 1 || parsed.data.intervalHours > 24 || 24 % parsed.data.intervalHours !== 0) {
    throw new Error("定时任务间隔必须能整除 24 小时");
  }
  return {
    mode: "interval",
    intervalHours: parsed.data.intervalHours,
    timezone,
    cronExpression: `0 */${parsed.data.intervalHours} * * *`,
    dailyRetry,
  };
}

export function hasPrimarySchedulePassedToday(schedule: CheckinSchedule, date: Date): boolean {
  if (schedule.mode === "interval") {
    return true;
  }
  const day = shanghaiDayKey(date);
  return date.getTime() >= new Date(`${day}T${schedule.time}:00+08:00`).getTime();
}

function hasDailyCronExpressionPassedToday(expression: string, date: Date): boolean {
  const match = DAILY_CRON_PATTERN.exec(expression);
  if (!match) return false;
  const minute = Number(match[1]);
  const hour = Number(match[2]);
  if (hour > 23 || minute > 59) return false;
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const day = shanghaiDayKey(date);
  return date.getTime() >= new Date(`${day}T${time}:00+08:00`).getTime();
}

export function checkinScheduleToCron(schedule: CheckinSchedule) {
  return schedule.cronExpression;
}

export function defaultCheckinSchedule(): CheckinSchedule {
  return normalizeCheckinSchedule({ mode: "daily", time: DEFAULT_DAILY_TIME });
}

function publicSchedule(schedule: CheckinSchedule, source: CheckinScheduleView["source"]): CheckinScheduleView {
  return { ...schedule, source };
}

export function getPublicCheckinSchedule(repository = createCheckinScheduleRepository()) {
  const configured = repository.getSchedule();
  return configured
    ? publicSchedule(configured, "database")
    : publicSchedule(defaultCheckinSchedule(), "default");
}

function serializeSchedule(schedule: CheckinSchedule) {
  if (schedule.mode === "daily") {
    return JSON.stringify({
      mode: schedule.mode,
      time: schedule.time,
      timezone: schedule.timezone,
      dailyRetry: schedule.dailyRetry,
    });
  }
  return JSON.stringify({
    mode: schedule.mode,
    intervalHours: schedule.intervalHours,
    timezone: schedule.timezone,
    dailyRetry: schedule.dailyRetry,
  });
}

export function createCheckinScheduleRepository(database = db): CheckinScheduleRepository {
  return {
    getSchedule() {
      const value =
        database
          .select({ value: systemSettings.value })
          .from(systemSettings)
          .where(eq(systemSettings.key, SCHEDULE_SETTING_KEY))
          .get()?.value ?? null;
      if (!value) return null;
      try {
        return normalizeCheckinSchedule(JSON.parse(value));
      } catch {
        return null;
      }
    },
    setSchedule(schedule) {
      database
        .insert(systemSettings)
        .values({
          key: SCHEDULE_SETTING_KEY,
          value: serializeSchedule(schedule),
          updatedAt: new Date().toISOString(),
        })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: { value: serializeSchedule(schedule), updatedAt: new Date().toISOString() },
        })
        .run();
    },
  };
}

export function getEffectiveCronSchedule(repository = createCheckinScheduleRepository()) {
  const configured = repository.getSchedule();
  if (configured) {
    return {
      cronExpression: configured.cronExpression,
      timezone: configured.timezone,
      dailyRetry: { ...configured.dailyRetry },
      hasPrimaryWindowPassedToday: (date: Date) => hasPrimarySchedulePassedToday(configured, date),
    };
  }
  const envExpression = process.env.CRON_SCHEDULE;
  if (envExpression) {
    return {
      cronExpression: envExpression,
      timezone: process.env.CRON_TIMEZONE ?? DEFAULT_TIMEZONE,
      dailyRetry: { ...DEFAULT_DAILY_RETRY_POLICY },
      hasPrimaryWindowPassedToday: (date: Date) =>
        hasDailyCronExpressionPassedToday(envExpression, date),
    };
  }
  const fallback = defaultCheckinSchedule();
  return {
    cronExpression: fallback.cronExpression,
    timezone: process.env.CRON_TIMEZONE ?? DEFAULT_TIMEZONE,
    dailyRetry: { ...fallback.dailyRetry },
    hasPrimaryWindowPassedToday: (date: Date) => hasPrimarySchedulePassedToday(fallback, date),
  };
}

export function createCheckinScheduleHandlers({
  authenticate,
  repository,
  reloadSchedule = () => undefined,
  getRetryState,
}: {
  authenticate: Authenticate;
  repository: CheckinScheduleRepository;
  reloadSchedule?: () => Awaitable<void>;
  getRetryState?: () => DailyRetrySnapshot;
}) {
  return {
    async GET(request: Request) {
      const admin = await requireAdmin(authenticate, request);
      if (!admin.ok) return admin.response;

      return response({
        setting: await getPublicCheckinSchedule(repository),
        ...(getRetryState ? { retryState: getRetryState() } : {}),
      });
    },

    async PUT(request: Request) {
      const admin = await requireAdmin(authenticate, request);
      if (!admin.ok) return admin.response;

      const body = await parseJson(request);
      if (!body.ok) return body.response;

      try {
        const schedule = normalizeCheckinSchedule(body.value);
        await repository.setSchedule(schedule);
        await reloadSchedule();
        return response({
          setting: publicSchedule(schedule, "database"),
          ...(getRetryState ? { retryState: getRetryState() } : {}),
        });
      } catch (error) {
        return errorResponse(error instanceof Error ? error.message : "定时任务设置更新失败", 400);
      }
    },
  };
}
