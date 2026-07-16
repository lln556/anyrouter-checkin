"use client";

import { ChevronLeft, ChevronRight, Route, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/client-api";
import type {
  CheckinAttemptView,
  PaginationView,
  PlatformAccountView,
} from "@/lib/client-types";
import { formatDateTime } from "@/lib/format";

const PAGE_SIZE = 20;

function ResultBadge({ attempt }: { attempt: CheckinAttemptView }) {
  return attempt.success ? (
    <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">成功</Badge>
  ) : (
    <Badge className="border-red-200 bg-red-50 text-red-700">失败</Badge>
  );
}

function formatDuration(milliseconds: number) {
  if (milliseconds < 1_000) return `${milliseconds} ms`;
  return `${(milliseconds / 1_000).toFixed(1)} s`;
}

function AttemptMobileItem({ attempt }: { attempt: CheckinAttemptView }) {
  return (
    <article className="border-b p-4 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{attempt.ownerUsername} / {attempt.accountName}</p>
          <p className="font-data mt-1 text-xs">{formatDateTime(attempt.createdAt)}</p>
          <p className="font-data mt-0.5 text-[11px] text-muted-foreground">操作 {attempt.operationId.slice(0, 8)}</p>
        </div>
        <ResultBadge attempt={attempt} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
        <div>
          <dt className="text-muted-foreground">尝试</dt>
          <dd className="font-data mt-1">第 {attempt.attemptNumber} / {attempt.operationAttemptCount} 次</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">HTTP / 耗时</dt>
          <dd className="font-data mt-1">{attempt.statusCode ?? "--"} / {formatDuration(attempt.durationMs)}</dd>
        </div>
        <div className="col-span-2 min-w-0">
          <dt className="text-muted-foreground">节点 / 出口 IP</dt>
          <dd className="font-data mt-1 break-all">
            {attempt.nodeName ?? "外部代理"}{attempt.nodeType ? ` (${attempt.nodeType})` : ""} / {attempt.outboundIp ?? "--"}
          </dd>
        </div>
        <div className="col-span-2 min-w-0">
          <dt className="text-muted-foreground">结果</dt>
          <dd className="mt-1 break-words">{attempt.message ?? "--"}</dd>
        </div>
      </dl>
    </article>
  );
}

export function CheckinAttemptList({ accounts }: { accounts: PlatformAccountView[] }) {
  const [attempts, setAttempts] = useState<CheckinAttemptView[]>([]);
  const [pagination, setPagination] = useState<PaginationView>({ page: 1, pageSize: PAGE_SIZE, total: 0 });
  const [page, setPage] = useState(1);
  const [accountId, setAccountId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const accountOptions = useMemo(
    () => [...accounts].sort((left, right) => left.username.localeCompare(right.username, "zh-CN")),
    [accounts],
  );

  useEffect(() => {
    let cancelled = false;
    const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (accountId) query.set("accountId", accountId);
    setLoading(true);
    setError("");
    void apiFetch<{ attempts: CheckinAttemptView[]; pagination: PaginationView }>(
      `/api/admin/checkin-attempts?${query}`,
    )
      .then((data) => {
        if (cancelled) return;
        setAttempts(data.attempts);
        setPagination(data.pagination);
      })
      .catch((requestError) => {
        if (cancelled) return;
        setAttempts([]);
        setError(requestError instanceof Error ? requestError.message : "签到尝试记录加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, page]);

  const start = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1;
  const end = Math.min(pagination.page * pagination.pageSize, pagination.total);

  return (
    <section className="mt-6 overflow-hidden rounded-md border bg-white">
      <div className="flex flex-col gap-3 border-b bg-muted/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <ShieldAlert className="h-4 w-4 shrink-0 text-primary" />
          <span>签到节点审计</span>
          <span className="font-data text-xs font-normal text-muted-foreground">{pagination.total} 次尝试</span>
        </div>
        <select
          className="h-9 min-w-0 rounded-md border bg-white px-3 text-xs text-foreground sm:w-64"
          value={accountId}
          disabled={loading}
          aria-label="按平台账号筛选签到尝试"
          onChange={(event) => {
            setAccountId(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部账号</option>
          {accountOptions.map((account) => (
            <option key={account.id} value={account.id}>
              {account.ownerUsername} / {account.username}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="space-y-3 p-5">
          <Skeleton className="h-11" />
          <Skeleton className="h-11" />
          <Skeleton className="h-11" />
        </div>
      ) : error ? (
        <div className="m-4 rounded-sm border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
      ) : attempts.length === 0 ? (
        <div className="px-5 py-14 text-center">
          <Route className="mx-auto h-5 w-5 text-muted-foreground" />
          <p className="mt-3 text-sm font-semibold">暂无签到尝试记录</p>
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1120px] table-fixed text-left text-sm">
              <thead className="border-b bg-muted/45 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="w-28 px-4 py-3 font-semibold">时间</th>
                  <th scope="col" className="w-40 px-4 py-3 font-semibold">用户 / 账号</th>
                  <th scope="col" className="w-20 px-4 py-3 font-semibold">尝试</th>
                  <th scope="col" className="w-56 px-4 py-3 font-semibold">节点</th>
                  <th scope="col" className="w-36 px-4 py-3 font-semibold">出口 IP</th>
                  <th scope="col" className="w-24 px-4 py-3 font-semibold">状态</th>
                  <th scope="col" className="w-24 px-4 py-3 font-semibold">耗时</th>
                  <th scope="col" className="px-4 py-3 font-semibold">结果</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {attempts.map((attempt) => (
                  <tr key={attempt.id} className="hover:bg-muted/35">
                    <td className="font-data whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                      <p>{formatDateTime(attempt.createdAt)}</p>
                      <p className="mt-0.5" title={attempt.operationId}>操作 {attempt.operationId.slice(0, 8)}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="truncate text-xs text-muted-foreground" title={attempt.ownerUsername}>{attempt.ownerUsername}</p>
                      <p className="mt-0.5 truncate font-medium" title={attempt.accountName}>{attempt.accountName}</p>
                    </td>
                    <td className="font-data whitespace-nowrap px-4 py-3">
                      {attempt.attemptNumber} / {attempt.operationAttemptCount}
                    </td>
                    <td className="px-4 py-3">
                      <p className="truncate font-medium" title={attempt.nodeName ?? "外部代理"}>{attempt.nodeName ?? "外部代理"}</p>
                      <p className="font-data mt-0.5 text-xs text-muted-foreground">{attempt.nodeType ?? "--"}</p>
                    </td>
                    <td className="font-data truncate px-4 py-3 text-xs" title={attempt.outboundIp ?? undefined}>
                      {attempt.outboundIp ?? "--"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <ResultBadge attempt={attempt} />
                        <span className="font-data text-xs text-muted-foreground">{attempt.statusCode ?? "--"}</span>
                      </div>
                    </td>
                    <td className="font-data whitespace-nowrap px-4 py-3 text-xs">{formatDuration(attempt.durationMs)}</td>
                    <td className="truncate px-4 py-3 text-xs text-muted-foreground" title={attempt.message ?? undefined}>
                      {attempt.message ?? "--"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="md:hidden">
            {attempts.map((attempt) => <AttemptMobileItem key={attempt.id} attempt={attempt} />)}
          </div>
        </>
      )}

      <div className="flex items-center justify-between border-t px-4 py-3">
        <p className="font-data text-xs text-muted-foreground">{start}-{end} / {pagination.total}</p>
        <div className="flex gap-1">
          <Button
            size="icon"
            variant="outline"
            aria-label="上一页签到尝试"
            title="上一页"
            disabled={loading || page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            size="icon"
            variant="outline"
            aria-label="下一页签到尝试"
            title="下一页"
            disabled={loading || page * PAGE_SIZE >= pagination.total}
            onClick={() => setPage((current) => current + 1)}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </section>
  );
}
