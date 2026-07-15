"use client";

import { KeyRound, LoaderCircle, Play, RefreshCw, Trash2, UserRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { UpdateSessionDialog } from "@/components/accounts/update-session-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { apiFetch } from "@/lib/client-api";
import type { AccountView, CheckinResultView } from "@/lib/client-types";
import { formatDateTime, formatMoney, formatSignedMoney } from "@/lib/format";

function BalanceDeltaBadge({ value }: { value: number | null }) {
  const label = formatSignedMoney(value);
  if (!label) return null;
  const positive = value !== null && value > 0;
  const negative = value !== null && value < 0;
  return (
    <Badge
      className={
        positive
          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
          : negative
            ? "border-red-200 bg-red-50 text-red-700"
            : "border-neutral-200 bg-neutral-50 text-neutral-600"
      }
    >
      {label}
    </Badge>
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
      <article className="grid min-h-[210px] rounded-md border bg-white shadow-sm lg:grid-cols-[1fr_190px]">
        <div className="p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-secondary text-primary">
                <UserRound className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className="truncate font-semibold">{account.username}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Session 更新于 {formatDateTime(account.sessionRefreshedAt ?? account.createdAt)}
                </p>
              </div>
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
          <div className="mt-6 grid grid-cols-2 gap-5 border-t pt-5 md:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground">当前余额</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <p className="font-data text-xl font-semibold">{formatMoney(account.balance)}</p>
                <BalanceDeltaBadge value={account.balanceDelta} />
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">今日签到</p>
              <TodayCheckin account={account} />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">最后签到</p>
              <div className="mt-1 flex items-center gap-2">
                <StatusBadge idle={!account.lastCheckinStatus} success={account.lastCheckinStatus === "success"} />
                <span className="font-data text-xs text-muted-foreground">
                  {formatDateTime(account.lastCheckinAt)}
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 border-t bg-muted/30 p-4 lg:flex-col lg:items-stretch lg:justify-center lg:border-l lg:border-t-0">
          <Button
            size="sm"
            className="flex-1 lg:flex-none"
            disabled={action !== null}
            onClick={() =>
              void run(
                "checkin",
                () => apiFetch<{ result: CheckinResultView }>(`/api/accounts/${account.id}/checkin`, { method: "POST" }),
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
            className="flex-1 lg:flex-none"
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
            className="flex-1 lg:flex-none"
            disabled={action !== null}
            onClick={() => setSessionOpen(true)}
          >
            <KeyRound className="h-4 w-4" />
            更新凭证
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="hidden text-muted-foreground hover:text-destructive lg:inline-flex"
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
          <Button
            size="icon"
            variant="ghost"
            className="text-muted-foreground hover:text-destructive lg:hidden"
            aria-label="删除账号"
            title="删除账号"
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
          </Button>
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
