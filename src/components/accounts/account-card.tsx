"use client";

import {
  ChevronDown,
  ChevronUp,
  KeyRound,
  LoaderCircle,
  Play,
  RefreshCw,
  Trash2,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { CheckinCalendar } from "@/components/accounts/checkin-calendar";
import { UpdateSessionDialog } from "@/components/accounts/update-session-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { apiFetch } from "@/lib/client-api";
import type { AccountView, CheckinResultView } from "@/lib/client-types";
import { formatDateTime, formatMoney, formatSignedMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

function IncomeBadge({ value }: { value: number | null }) {
  const label = formatSignedMoney(value);
  if (!label) return <span className="text-xs text-muted-foreground">--</span>;
  return <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">{label}</Badge>;
}

function AutoBadge({ active }: { active: boolean }) {
  return active ? (
    <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">自动</Badge>
  ) : (
    <Badge className="border-neutral-200 bg-neutral-50 text-neutral-600">暂停</Badge>
  );
}

function Metric({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "income";
}) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          "font-data mt-1 truncate text-base font-semibold",
          tone === "income" && "text-emerald-700",
        )}
      >
        {value}
      </p>
    </div>
  );
}

function TodayCheckin({ account }: { account: AccountView }) {
  return (
    <div className="mt-1 flex min-w-0 items-center gap-2">
      <StatusBadge idle={!account.todayCheckinStatus} success={account.todayCheckinStatus === "success"} />
      <span className="font-data truncate text-xs text-muted-foreground">
        {formatDateTime(account.todayCheckinAt)}
      </span>
    </div>
  );
}

export function AccountCard({ account, onChanged }: { account: AccountView; onChanged: () => Promise<void> }) {
  const [action, setAction] = useState<"checkin" | "balance" | "delete" | "toggle" | null>(null);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);

  async function run(type: typeof action, task: () => Promise<unknown>, success: string) {
    setAction(type);
    try {
      await task();
      toast.success(success);
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "操作失败");
    } finally {
      setAction(null);
    }
  }

  return (
    <>
      <article className="overflow-hidden rounded-md border bg-white shadow-sm">
        <div className="grid min-h-[104px] gap-4 p-4 lg:grid-cols-[minmax(220px,1.2fr)_minmax(360px,2fr)_96px] lg:items-center">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-secondary text-primary">
              <UserRound className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate font-semibold">{account.username}</h2>
                <AutoBadge active={account.isActive} />
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Session 更新于 {formatDateTime(account.sessionRefreshedAt ?? account.createdAt)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric label="余额" value={formatMoney(account.balance)} />
            <Metric label="累计收入" value={formatMoney(account.totalCheckinIncome)} tone="income" />
            <Metric label="累计消耗" value={formatMoney(account.usedQuota)} />
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">今日</p>
              <div className="mt-1 flex items-center gap-2">
                <StatusBadge idle={!account.todayCheckinStatus} success={account.todayCheckinStatus === "success"} />
                <IncomeBadge value={account.todayCheckinIncome} />
              </div>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-24 justify-self-start lg:justify-self-end"
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            {expanded ? "收起" : "展开"}
          </Button>
        </div>

        <div
          className={cn(
            "grid gap-4 border-t bg-muted/20 p-4 xl:grid-cols-[minmax(260px,360px)_1fr]",
            !expanded && "hidden",
          )}
        >
            <section className="rounded-md border bg-white p-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold">账号控制</h3>
                  <p className="mt-1 text-xs text-muted-foreground">手动签到、刷新额度或更新凭证。</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="whitespace-nowrap text-xs text-muted-foreground">自动签到</span>
                  <Switch
                    aria-label={`${account.username} 自动签到`}
                    checked={account.isActive}
                    disabled={action !== null}
                    onCheckedChange={(checked) =>
                      void run(
                        "toggle",
                        () =>
                          apiFetch(`/api/accounts/${account.id}`, {
                            method: "PUT",
                            body: JSON.stringify({ isActive: checked }),
                          }),
                        checked ? "已启用自动签到" : "已暂停自动签到",
                      )
                    }
                  />
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-sm border bg-muted/30 p-3">
                  <p className="text-xs text-muted-foreground">今日签到</p>
                  <TodayCheckin account={account} />
                </div>
                <div className="rounded-sm border bg-muted/30 p-3">
                  <p className="text-xs text-muted-foreground">最后签到</p>
                  <div className="mt-1 flex items-center gap-2">
                    <StatusBadge idle={!account.lastCheckinStatus} success={account.lastCheckinStatus === "success"} />
                    <span className="font-data truncate text-xs text-muted-foreground">
                      {formatDateTime(account.lastCheckinAt)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 grid gap-2">
                <Button
                  size="sm"
                  disabled={action !== null}
                  onClick={() =>
                    void run(
                      "checkin",
                      () =>
                        apiFetch<{ result: CheckinResultView }>(`/api/accounts/${account.id}/checkin`, {
                          method: "POST",
                        }),
                      "签到已完成",
                    )
                  }
                >
                  {action === "checkin" ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4 fill-current" />
                  )}
                  立即签到
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={action !== null}
                  onClick={() =>
                    void run(
                      "balance",
                      () => apiFetch(`/api/accounts/${account.id}/balance`, { method: "POST" }),
                      "余额已刷新",
                    )
                  }
                >
                  {action === "balance" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                  刷新余额
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={action !== null}
                  onClick={() => setSessionOpen(true)}
                >
                  <KeyRound className="h-4 w-4" />
                  更新凭证
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={action !== null}
                  onClick={() => {
                    if (window.confirm(`删除 ${account.username}？关联签到记录也会删除。`)) {
                      void run(
                        "delete",
                        () => apiFetch(`/api/accounts/${account.id}`, { method: "DELETE" }),
                        "账号已删除",
                      );
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  删除账号
                </Button>
              </div>
            </section>

            <CheckinCalendar
              days={account.checkinCalendar}
              accountName={account.username}
              startMonth={account.checkinCalendarStartMonth}
              endMonth={account.checkinCalendarEndMonth}
            />
          </div>
      </article>

      <UpdateSessionDialog
        account={account}
        open={sessionOpen}
        onClose={() => setSessionOpen(false)}
        onUpdated={onChanged}
      />
    </>
  );
}
