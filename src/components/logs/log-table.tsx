"use client";

import { ChevronLeft, ChevronRight, History } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { apiFetch } from "@/lib/client-api";
import type { AccountView, CheckinLogView } from "@/lib/client-types";
import { formatDateTime, formatMoney } from "@/lib/format";

const PAGE_SIZE = 20;

export function LogTable() {
  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [logs, setLogs] = useState<CheckinLogView[]>([]);
  const [accountId, setAccountId] = useState("");
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (accountId) query.set("accountId", accountId);
      const [accountData, logData] = await Promise.all([
        apiFetch<{ accounts: AccountView[] }>("/api/accounts"),
        apiFetch<{ logs: CheckinLogView[]; pagination: { total: number } }>(`/api/checkin/logs?${query}`),
      ]);
      setAccounts(accountData.accounts);
      setLogs(logData.logs);
      setTotal(logData.pagination.total);
      setError("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "签到记录加载失败");
    } finally {
      setLoading(false);
    }
  }, [accountId, offset]);
  useEffect(() => { void load(); }, [load]);

  const start = total === 0 ? 0 : offset + 1;
  const end = Math.min(offset + PAGE_SIZE, total);

  return (
    <>
      <PageHeader eyebrow="Audit trail" title="签到记录" description="查看每次自动或手动签到的结果、收入与签到后额度快照。" />
      <section className="overflow-hidden rounded-md border bg-white">
        <div className="flex flex-col justify-between gap-3 border-b bg-muted/30 px-4 py-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2 text-sm font-semibold"><History className="h-4 w-4 text-primary" />全部记录</div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">账号筛选<select className="h-9 min-w-40 rounded-md border bg-white px-3 text-sm text-foreground" value={accountId} onChange={(event) => { setAccountId(event.target.value); setOffset(0); }}><option value="">全部账号</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.username}</option>)}</select></label>
        </div>
        {loading ? <div className="space-y-3 p-5"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : error ? <div className="m-4 rounded-sm border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div> : logs.length === 0 ? <div className="px-5 py-16 text-center"><p className="font-semibold">没有符合条件的签到记录</p><p className="mt-1 text-sm text-muted-foreground">执行签到后，结果会出现在这里。</p></div> : (
          <div className="overflow-x-auto scrollbar-thin"><table className="w-full min-w-[880px] text-left text-sm"><thead className="border-b bg-muted/45 text-xs text-muted-foreground"><tr><th className="px-4 py-3 font-semibold">时间</th><th className="px-4 py-3 font-semibold">账号</th><th className="px-4 py-3 font-semibold">状态</th><th className="px-4 py-3 font-semibold">消息</th><th className="px-4 py-3 text-right font-semibold">收入</th><th className="px-4 py-3 text-right font-semibold">余额</th><th className="px-4 py-3 text-right font-semibold">累计消耗</th></tr></thead><tbody className="divide-y">{logs.map((log) => <tr key={log.id} className="hover:bg-muted/35"><td className="font-data whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">{formatDateTime(log.createdAt)}</td><td className="px-4 py-3 font-medium">{log.username}</td><td className="px-4 py-3"><StatusBadge success={log.success} /></td><td className="max-w-[300px] truncate px-4 py-3 text-muted-foreground" title={log.message ?? ""}>{log.message ?? "--"}</td><td className="font-data whitespace-nowrap px-4 py-3 text-right text-emerald-700">{formatMoney(log.income)}</td><td className="font-data whitespace-nowrap px-4 py-3 text-right">{formatMoney(log.balance)}</td><td className="font-data whitespace-nowrap px-4 py-3 text-right">{formatMoney(log.usedQuota)}</td></tr>)}</tbody></table></div>
        )}
        <div className="flex items-center justify-between border-t px-4 py-3"><p className="font-data text-xs text-muted-foreground">{start}-{end} / {total}</p><div className="flex gap-1"><Button size="icon" variant="outline" aria-label="上一页" title="上一页" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}><ChevronLeft className="h-4 w-4" /></Button><Button size="icon" variant="outline" aria-label="下一页" title="下一页" disabled={offset + PAGE_SIZE >= total || loading} onClick={() => setOffset(offset + PAGE_SIZE)}><ChevronRight className="h-4 w-4" /></Button></div></div>
      </section>
    </>
  );
}
