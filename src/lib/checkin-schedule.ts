import { eq } from "drizzle-orm";
import { z } from "zod";

import type { AuthUser } from "./auth";
import { db } from "./db";
import { systemSettings } from "./db/schema";

type Awaitable<T> = T | Promise<T>;
type Authenticate = (request: Request) => Awaitable<AuthUser | null>;

const SCHEDULE_SETTING_KEY = "checkin_schedule";
const DEFAULT_TIMEZONE = "Asia/Shanghai";
const DEFAULT_DAILY_TIME = "00:05";

export type CheckinSchedule =
  | {
      mode: "daily";
      time: string;
      timezone: string;
      cronExpression: string;
    }
  | {
      mode: "interval";
      intervalHours: number;
      timezone: string;
      cronExpression: string;
    };

export type CheckinScheduleView = CheckinSchedule & {
  source?: "database" | "default";
};

export interface CheckinScheduleRepository {
  getSchedule(): CheckinSchedule | null;
  setSchedule(schedule: CheckinSchedule): void;
}

const scheduleSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("daily"),
    time: z.string(),
    timezone: z.string().optional(),
  }),
  z.object({
    mode: z.literal("interval"),
    intervalHours: z.number().int(),
    timezone: z.string().optional(),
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

export function normalizeCheckinSchedule(value: unknown): CheckinSchedule {
  const parsed = scheduleSchema.safeParse(value);
  if (!parsed.success) throw new Error("定时任务设置无效");

  const timezone = normalizeTimezone(parsed.data.timezone);
  if (parsed.data.mode === "daily") {
    const { hour, minute } = parseDailyTime(parsed.data.time);
    return {
      mode: "daily",
      time: parsed.data.time,
      timezone,
      cronExpression: `${minute} ${hour} * * *`,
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
  };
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
    return JSON.stringify({ mode: schedule.mode, time: schedule.time, timezone: schedule.timezone });
  }
  return JSON.stringify({
    mode: schedule.mode,
    intervalHours: schedule.intervalHours,
    timezone: schedule.timezone,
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
    return { cronExpression: configured.cronExpression, timezone: configured.timezone };
  }
  return {
    cronExpression: process.env.CRON_SCHEDULE ?? defaultCheckinSchedule().cronExpression,
    timezone: process.env.CRON_TIMEZONE ?? DEFAULT_TIMEZONE,
  };
}

export function createCheckinScheduleHandlers({
  authenticate,
  repository,
  reloadSchedule = () => undefined,
}: {
  authenticate: Authenticate;
  repository: CheckinScheduleRepository;
  reloadSchedule?: () => Awaitable<void>;
}) {
  return {
    async GET(request: Request) {
      const admin = await requireAdmin(authenticate, request);
      if (!admin.ok) return admin.response;

      return response({ setting: await getPublicCheckinSchedule(repository) });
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
        return response({ setting: publicSchedule(schedule, "database") });
      } catch (error) {
        return errorResponse(error instanceof Error ? error.message : "定时任务设置更新失败", 400);
      }
    },
  };
}
