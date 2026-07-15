"use client";

import { CalendarCheck2, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";

import type { CheckinCalendarDayView } from "@/lib/client-types";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const weekLabels = ["一", "二", "三", "四", "五", "六", "日"];

function parseDayKey(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return {
    year: year || new Date().getFullYear(),
    month: month || new Date().getMonth() + 1,
    day: day || new Date().getDate(),
  };
}

function dayKey(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDays(year: number, month: number, day: number, offset: number) {
  const date = new Date(Date.UTC(year, month - 1, day + offset));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function monthLabel(year: number, month: number) {
  return `${year} 年 ${month} 月`;
}

function normalizeMonth(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}$/.test(value)) {
    const now = new Date();
    return dayKey(now.getFullYear(), now.getMonth() + 1, 1).slice(0, 7);
  }
  return value;
}

function compareMonth(left: string, right: string) {
  return left.localeCompare(right);
}

function shiftMonth(value: string, offset: number) {
  const [year, month] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year || new Date().getFullYear(), (month || 1) - 1 + offset, 1));
  return dayKey(date.getUTCFullYear(), date.getUTCMonth() + 1, 1).slice(0, 7);
}

function buildMonthGrid(month: string) {
  const anchor = parseDayKey(`${month}-01`);
  const firstWeekday = new Date(Date.UTC(anchor.year, anchor.month - 1, 1)).getUTCDay();
  const leadingDays = (firstWeekday + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, index) => {
    const date = addDays(anchor.year, anchor.month, 1, index - leadingDays);
    return {
      ...date,
      date: dayKey(date.year, date.month, date.day),
      inMonth: date.month === anchor.month,
    };
  });
  return { anchor, cells };
}

function statusText(day: CheckinCalendarDayView | undefined) {
  if (!day?.status) return "未签到";
  if (day.status === "failed") return "签到失败";
  return day.income ? `签到成功，收入 ${formatMoney(day.income)}` : "签到成功";
}

export function CheckinCalendar({
  days,
  accountName,
  startMonth,
  endMonth,
}: {
  days: CheckinCalendarDayView[];
  accountName: string;
  startMonth: string | null;
  endMonth: string | null;
}) {
  const firstMonth = normalizeMonth(startMonth);
  const lastMonth = normalizeMonth(endMonth);
  const [currentMonth, setCurrentMonth] = useState(lastMonth);
  const byDate = useMemo(() => new Map(days.map((day) => [day.date, day])), [days]);
  const { anchor, cells } = buildMonthGrid(currentMonth);
  const previousMonth = shiftMonth(currentMonth, -1);
  const nextMonth = shiftMonth(currentMonth, 1);
  const canGoPrevious = compareMonth(previousMonth, firstMonth) >= 0;
  const canGoNext = compareMonth(nextMonth, lastMonth) <= 0;
  const monthIncome = cells.reduce((total, cell) => {
    const day = byDate.get(cell.date);
    return total + (cell.inMonth && day?.status === "success" ? day.income ?? 0 : 0);
  }, 0);

  return (
    <section className="rounded-md border bg-white">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="grid h-8 w-8 place-items-center rounded-md bg-emerald-50 text-emerald-700">
            <CalendarCheck2 className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold">签到日历</h3>
            <p className="font-data text-xs text-muted-foreground">
              {monthLabel(anchor.year, anchor.month)} · 收入 {formatMoney(monthIncome)}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="h-8 w-8"
            aria-label="上一月"
            title="上一月"
            disabled={!canGoPrevious}
            onClick={() => setCurrentMonth(previousMonth)}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="h-8 w-8"
            aria-label="下一月"
            title="下一月"
            disabled={!canGoNext}
            onClick={() => setCurrentMonth(nextMonth)}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="p-3">
        <div className="mb-3 flex items-center justify-end gap-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />成功</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-red-400" />失败</span>
        </div>
        <div className="mb-2 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground">
          {weekLabels.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1" aria-label={`${accountName} 签到日历`}>
          {cells.map((cell) => {
            const day = byDate.get(cell.date);
            const success = day?.status === "success";
            const failed = day?.status === "failed";
            return (
              <div
                key={cell.date}
                title={`${cell.date} · ${statusText(day)}`}
                className={cn(
                  "flex min-h-14 flex-col justify-between rounded-md border px-1.5 py-1.5 text-left transition-colors",
                  cell.inMonth ? "bg-white" : "bg-muted/25 text-muted-foreground",
                  success && "border-emerald-300 bg-emerald-50 text-emerald-900",
                  failed && "border-red-200 bg-red-50 text-red-900",
                  !day?.status && "border-muted",
                )}
              >
                <span className="font-data text-xs font-semibold">{cell.day}</span>
                <span
                  className={cn(
                    "h-1.5 w-full rounded-full bg-muted",
                    success && "bg-emerald-500",
                    failed && "bg-red-400",
                  )}
                />
                {success && day?.income ? (
                  <span className="font-data truncate text-[10px] text-emerald-700">
                    {formatMoney(day.income)}
                  </span>
                ) : (
                  <span className="h-3" />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
