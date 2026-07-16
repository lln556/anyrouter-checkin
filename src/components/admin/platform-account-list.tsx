"use client";

import { ChevronLeft, ChevronRight, ShieldCheck, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { apiFetch } from "@/lib/client-api";
import type { PaginationView, PlatformAccountView } from "@/lib/client-types";
import { formatDateTime, formatMoney, formatSignedMoney } from "@/lib/format";
import { AdminControlPanel } from "./admin-control-panel";
import { CheckinAttemptList } from "./checkin-attempt-list";

const PAGE_SIZE = 20;

export function shouldRequestAdminAccounts(loading: boolean, role?: string) {
  return !loading && role === "admin";
}

function AutomaticBadge({ active }: { active: boolean }) {
  return active ? (
    <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">启用</Badge>
  ) : (
    <Badge className="border-neutral-200 bg-neutral-50 text-neutral-600">停用</Badge>
  );
}

function LastCheckin({ account }: { account: PlatformAccountView }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <StatusBadge idle={!account.lastCheckinStatus} success={account.lastCheckinStatus === "success"} />
      <span className="font-data truncate text-xs text-muted-foreground">{formatDateTime(account.lastCheckinAt)}</span>
    </div>
  );
}

function TodayCheckin({ account }: { account: PlatformAccountView }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <StatusBadge idle={!account.todayCheckinStatus} success={account.todayCheckinStatus === "success"} />
      <span className="font-data truncate text-xs text-muted-foreground">{formatDateTime(account.todayCheckinAt)}</span>
    </div>
  );
}

function IncomeBadge({ value }: { value: number | null }) {
  const label = formatSignedMoney(value);
  if (!label) return null;
  return <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">{label}</Badge>;
}

function AccountMobileItem({ account }: { account: PlatformAccountView }) {
  return (
    <article className="border-b p-4 last:border-b-0">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">归属用户：{account.ownerUsername}</p>
          <h2 className="mt-1 break-all text-sm font-semibold">{account.username}</h2>
        </div>
        <AutomaticBadge active={account.isActive} />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div>
          <p className="text-xs text-muted-foreground">余额 / 今日收入</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <p className="font-data font-semibold">{formatMoney(account.balance)}</p>
            <IncomeBadge value={account.todayCheckinIncome} />
          </div>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">累计收入 / 消耗</p>
          <p className="font-data mt-1 text-xs text-muted-foreground">
            {formatMoney(account.totalCheckinIncome)} / {formatMoney(account.usedQuota)}
          </p>
        </div>
        <div className="col-span-2">
          <p className="text-xs text-muted-foreground">今日签到</p>
          <div className="mt-1">
            <TodayCheckin account={account} />
          </div>
        </div>
        <div className="col-span-2">
          <p className="text-xs text-muted-foreground">最后签到</p>
          <div className="mt-1">
            <LastCheckin account={account} />
          </div>
        </div>
      </div>
    </article>
  );
}

export function PlatformAccountList() {
  const { user, loading } = useAuth();
  const [accounts, setAccounts] = useState<PlatformAccountView[]>([]);
  const [pagination, setPagination] = useState<PaginationView>({ page: 1, pageSize: PAGE_SIZE, total: 0 });
  const [page, setPage] = useState(1);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (loading) return;
    if (user?.role !== "admin") {
      setAccounts([]);
      setPagination({ page: 1, pageSize: PAGE_SIZE, total: 0 });
      setError("");
      return;
    }
    if (!shouldRequestAdminAccounts(loading, user?.role)) return;

    let cancelled = false;
    setListLoading(true);
    setError("");

    void apiFetch<{ accounts: PlatformAccountView[]; pagination: PaginationView }>(
      `/api/admin/accounts?page=${page}&pageSize=${PAGE_SIZE}`,
    )
      .then((data) => {
        if (cancelled) return;
        setAccounts(data.accounts);
        setPagination(data.pagination);
      })
      .catch((requestError) => {
        if (cancelled) return;
        setAccounts([]);
        setError(requestError instanceof Error ? requestError.message : "平台账号加载失败");
      })
      .finally(() => {
        if (!cancelled) setListLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [loading, page, user?.role]);

  const start = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1;
  const end = Math.min(pagination.page * pagination.pageSize, pagination.total);
  const previousDisabled = listLoading || page <= 1;
  const nextDisabled = listLoading || page * PAGE_SIZE >= pagination.total;

  return (
    <>
      <PageHeader
        eyebrow="Platform administration"
        title="平台账号"
        description="只读查看全平台 AnyRouter 账号归属、余额、自动签到状态与最近签到时间。"
      />
      {user?.role !== "admin" && !loading ? (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">无权访问平台账号</p>
              <p className="mt-1 text-amber-700">当前账号不是管理员，无法查看全平台账号列表。</p>
            </div>
          </div>
        </div>
      ) : (
        <>
        {!loading && <AdminControlPanel />}
        <section className="overflow-hidden rounded-md border bg-white">
          <div className="flex items-center justify-between gap-3 border-b bg-muted/30 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2 text-sm font-semibold">
              <UsersRound className="h-4 w-4 shrink-0 text-primary" />
              <span>全平台账号</span>
            </div>
            <p className="font-data text-xs text-muted-foreground">{pagination.total} 个账号</p>
          </div>

          {loading || listLoading ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : error ? (
            <div className="m-4 rounded-sm border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
          ) : accounts.length === 0 ? (
            <div className="px-5 py-16 text-center">
              <p className="font-semibold">还没有平台账号</p>
              <p className="mt-1 text-sm text-muted-foreground">用户添加 AnyRouter Session 后会出现在这里。</p>
            </div>
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[1040px] text-left text-sm">
                  <thead className="border-b bg-muted/45 text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">归属用户</th>
                      <th scope="col" className="px-4 py-3 font-semibold">账号</th>
                      <th scope="col" className="px-4 py-3 text-right font-semibold">余额</th>
                      <th scope="col" className="px-4 py-3 text-right font-semibold">签到收入</th>
                      <th scope="col" className="px-4 py-3 text-right font-semibold">累计消耗</th>
                      <th scope="col" className="px-4 py-3 font-semibold">自动签到</th>
                      <th scope="col" className="px-4 py-3 font-semibold">今日签到</th>
                      <th scope="col" className="px-4 py-3 font-semibold">最后签到</th>
                      <th scope="col" className="px-4 py-3 font-semibold">创建时间</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {accounts.map((account) => (
                      <tr key={account.id} className="hover:bg-muted/35">
                        <td className="whitespace-nowrap px-4 py-3 font-medium">{account.ownerUsername}</td>
                        <td className="max-w-[260px] truncate px-4 py-3" title={account.username}>
                          {account.username}
                        </td>
                        <td className="font-data whitespace-nowrap px-4 py-3 text-right">
                          {formatMoney(account.balance)}
                        </td>
                        <td className="font-data whitespace-nowrap px-4 py-3 text-right text-emerald-700">
                          {formatMoney(account.totalCheckinIncome)}
                        </td>
                        <td className="font-data whitespace-nowrap px-4 py-3 text-right">
                          {formatMoney(account.usedQuota)}
                        </td>
                        <td className="px-4 py-3">
                          <AutomaticBadge active={account.isActive} />
                        </td>
                        <td className="px-4 py-3">
                          <TodayCheckin account={account} />
                        </td>
                        <td className="px-4 py-3">
                          <LastCheckin account={account} />
                        </td>
                        <td className="font-data whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                          {formatDateTime(account.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden">
                {accounts.map((account) => (
                  <AccountMobileItem key={account.id} account={account} />
                ))}
              </div>
            </>
          )}

          <div className="flex items-center justify-between border-t px-4 py-3">
            <p className="font-data text-xs text-muted-foreground">
              {start}-{end} / {pagination.total}
            </p>
            <div className="flex gap-1">
              <Button
                size="icon"
                variant="outline"
                className="h-9 w-9"
                aria-label="上一页"
                title="上一页"
                disabled={previousDisabled}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                variant="outline"
                className="h-9 w-9"
                aria-label="下一页"
                title="下一页"
                disabled={nextDisabled}
                onClick={() => setPage((current) => current + 1)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </section>
        <CheckinAttemptList accounts={accounts} />
        </>
      )}
    </>
  );
}
