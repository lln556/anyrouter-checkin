"use client";

import { Plus, Router } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/client-api";
import type { AccountView } from "@/lib/client-types";
import { AccountCard } from "./account-card";

export function AccountList() {
  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ accounts: AccountView[] }>("/api/accounts");
      setAccounts(data.accounts);
      setError("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "账号加载失败");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <PageHeader eyebrow="Account registry" title="AnyRouter 账号" description="管理 Session、自动签到状态与余额。" action={<Button asChild><Link href="/accounts/add"><Plus className="h-4 w-4" />添加 Session</Link></Button>} />
      {loading ? <div className="space-y-3"><Skeleton className="h-52" /><Skeleton className="h-52" /></div> : error ? <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div> : accounts.length === 0 ? (
        <div className="grid min-h-[360px] place-items-center rounded-md border border-dashed bg-white p-8 text-center"><div><div className="mx-auto grid h-12 w-12 place-items-center rounded-md bg-secondary text-primary"><Router className="h-6 w-6" /></div><h2 className="mt-4 font-bold">还没有 AnyRouter 账号</h2><p className="mt-2 text-sm text-muted-foreground">粘贴浏览器中的 session cookie 并验证后，即可执行签到。</p><Button asChild className="mt-5"><Link href="/accounts/add"><Plus className="h-4 w-4" />添加第一个 Session</Link></Button></div></div>
      ) : <div className="space-y-3">{accounts.map((account) => <AccountCard key={account.id} account={account} onChanged={load} />)}</div>}
    </>
  );
}
