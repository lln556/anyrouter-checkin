import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const LEGACY_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;
const SHANGHAI_DAY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Asia/Shanghai",
});
const DAY_MS = 24 * 60 * 60 * 1000;

/** 返回带时区的 UTC 时间，避免 SQLite 无时区字符串被浏览器误判。 */
export function now(): string {
  return new Date().toISOString();
}

export function parseUtcTimestamp(value: string): Date {
  const normalized = LEGACY_TIMESTAMP.test(value)
    ? `${value.replace(" ", "T")}Z`
    : value;
  return new Date(normalized);
}

export function normalizeUtcTimestamp(value: string | null | undefined) {
  if (!value) return value ?? null;
  const parsed = parseUtcTimestamp(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

export function normalizeShanghaiTimestamp(value: string | null | undefined) {
  if (!value) return value ?? null;
  const normalized = LEGACY_TIMESTAMP.test(value)
    ? `${value.replace(" ", "T")}+08:00`
    : value;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

/** 将 Date 格式化为上海本地时间 YYYY-MM-DD HH:MM:SS。 */
export function formatLocalTime(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).formatToParts(d);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}`;
}

export function shanghaiDayKey(value: Date | string): string {
  const date = typeof value === "string" ? parseUtcTimestamp(value) : value;
  return SHANGHAI_DAY_FORMATTER.format(date);
}

export function shanghaiDayBounds(date: Date): { day: string; start: Date; end: Date } {
  const day = shanghaiDayKey(date);
  const start = new Date(`${day}T00:00:00+08:00`);
  return { day, start, end: new Date(start.getTime() + DAY_MS) };
}
