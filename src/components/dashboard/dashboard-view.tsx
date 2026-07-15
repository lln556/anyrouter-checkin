"use client";

import { ArrowRight, Clock3, RadioTower } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { apiFetch } from "@/lib/client-api";
import type { AccountView, CheckinLogView, CheckinResultView } from "@/lib/client-types";
import { formatDateTime, formatMoney, isTodayInShanghai } from "@/lib/format";
import { QuickActions } from "./quick-actions";
import { StatsCards } from "./stats-cards";

export function DashboardView() {
  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [logs, setLogs] = useState<CheckinLogView[]>([]);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const [accountData, logData] = await Promise.all([
        apiFetch<{ accounts: AccountView[] }>("/api/accounts"),
        apiFetch<{ logs: CheckinLogView[] }>("/api/checkin/logs?limit=10"),
      ]);
      setAccounts(accountData.accounts);
      setLogs(logData.logs);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "数据加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAll() {
    setChecking(true);
    try {
      const data = await apiFetch<{ results: CheckinResultView[]; summary: { succeeded: number; failed: number } }>("/api/checkin", { method: "POST" });
      if (data.summary.failed) toast.warning(`签到完成：${data.summary.succeeded} 成功，${data.summary.failed} 失败`);
      else toast.success(`签到完成：${data.summary.succeeded} 个账号成功`);
      await load();
    } catch (requestError) {
      toast.error(requestError instanceof Error ? requestError.message : "批量签到失败");
    } finally {
      setChecking(false);
    }
  }

  const activeAccounts = accounts.filter((account) => account.isActive);
  const todaySuccesses = logs.filter((log) => log.success && isTodayInShanghai(log.createdAt)).length;
  const totalBalance = accounts.reduce((total, account) => total + (account.balance ?? 0), 0);
  const totalIncome = accounts.reduce((total, account) => total + account.totalCheckinIncome, 0);
  const totalUsedQuota = accounts.reduce((total, account) => total + (account.usedQuota ?? 0), 0);
  const todayRan = logs.some((log) => isTodayInShanghai(log.createdAt));

  return (
    <>
      <PageHeader
        eyebrow="Operations overview"
        title="签到概览"
        description="查看账号状态、余额与最近一次自动任务结果。"
        action={<QuickActions checking={checking} disabled={!activeAccounts.length} onCheckin={() => void runAll()} />}
      />

      <section className="mb-5 overflow-hidden rounded-md border bg-[#13201c] text-white">
        <div className="grid gap-5 px-5 py-5 sm:grid-cols-[180px_1fr_auto] sm:items-center sm:px-6">
          <div>
            <p className="text-xs font-semibold text-white/55">今日签到轨道</p>
            <p className="mt-1 font-data text-lg font-semibold">00:05 CST</p>
          </div>
          <div className="relative flex items-center">
            <span className="absolute inset-x-0 h-px bg-white/20" />
            <span className="relative grid h-8 w-8 place-items-center rounded-full border border-[#36d4a2] bg-[#13201c] text-[#36d4a2]">
              <RadioTower className="h-4 w-4" />
            </span>
            <span className="relative ml-auto grid h-8 w-8 place-items-center rounded-full border border-white/20 bg-[#13201c] text-white/60">
              <Clock3 className="h-4 w-4" />
            </span>
          </div>
          <div className="sm:text-right">
            <p className="text-xs text-white/55">任务状态</p>
            <p className="mt-1 text-sm font-semibold text-[#7ee6c2]">{todayRan ? "今日已执行" : "等待执行"}</p>
          </div>
        </div>
      </section>

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-3"><Skeleton className="h-32" /><Skeleton className="h-32" /><Skeleton className="h-32" /></div>
      ) : error ? (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
      ) : (
        <StatsCards
          accounts={activeAccounts.length}
          successes={todaySuccesses}
          balance={totalBalance}
          income={totalIncome}
          usedQuota={totalUsedQuota}
        />
      )}

      <section className="mt-8">
        <div className="mb-3 flex items-end justify-between">
          <div><p className="text-xs font-bold uppercase text-muted-foreground">Latest activity</p><h2 className="mt-1 text-lg font-bold">最近签到</h2></div>
          <Button asChild variant="ghost" size="sm"><Link href="/logs">全部记录<ArrowRight className="h-4 w-4" /></Link></Button>
        </div>
        <div className="overflow-hidden rounded-md border bg-white">
          {loading ? <div className="space-y-3 p-5"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : logs.length === 0 ? (
            <div className="px-5 py-12 text-center"><p className="font-semibold">还没有签到记录</p><p className="mt-1 text-sm text-muted-foreground">添加账号后可立即执行首次签到。</p></div>
          ) : (
            <div className="overflow-x-auto scrollbar-thin">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b bg-muted/60 text-xs text-muted-foreground"><tr><th className="px-4 py-3 font-semibold">时间</th><th className="px-4 py-3 font-semibold">账号</th><th className="px-4 py-3 font-semibold">状态</th><th className="px-4 py-3 font-semibold">收入</th><th className="px-4 py-3 font-semibold">余额</th><th className="px-4 py-3 font-semibold">结果</th></tr></thead>
                <tbody className="divide-y">
                  {logs.map((log) => <tr key={log.id} className="hover:bg-muted/35"><td className="font-data px-4 py-3 text-xs text-muted-foreground">{formatDateTime(log.createdAt)}</td><td className="px-4 py-3 font-medium">{log.username}</td><td className="px-4 py-3"><StatusBadge success={log.success} /></td><td className="font-data px-4 py-3 text-emerald-700">{formatMoney(log.income)}</td><td className="font-data px-4 py-3">{formatMoney(log.balance)}</td><td className="max-w-[300px] truncate px-4 py-3 text-muted-foreground">{log.message ?? "--"}</td></tr>)}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
