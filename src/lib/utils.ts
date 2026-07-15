import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** 返回当前本地时间字符串（Asia/Shanghai），格式 YYYY-MM-DD HH:MM:SS */
export function now(): string {
  return formatLocalTime(new Date());
}

/** 将 Date 格式化为本地时间字符串 YYYY-MM-DD HH:MM:SS */
export function formatLocalTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
