"use client";

import { ArrowLeft, Hash, KeyRound, LoaderCircle, Tag } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/client-api";

export function AddAccountForm() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const session = String(data.get("session") ?? "").trim();
    const apiUser = String(data.get("apiUser") ?? "").trim();
    try {
      await apiFetch("/api/accounts", {
        method: "POST",
        body: JSON.stringify({
          name: name || undefined,
          session,
          apiUser,
        }),
      });
      router.replace("/accounts");
      router.refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "账号添加失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <Button asChild variant="ghost" size="sm" className="mb-5 -ml-3">
        <Link href="/accounts">
          <ArrowLeft className="h-4 w-4" />
          返回账号列表
        </Link>
      </Button>

      <div className="mb-7">
        <p className="mb-2 text-xs font-bold uppercase text-primary">New credential</p>
        <h1 className="text-2xl font-bold sm:text-3xl">添加 AnyRouter 凭证</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          AnyRouter 需要
          <code className="mx-1 rounded bg-muted px-1.5 py-0.5 text-xs">session</code>
          cookie 与
          <code className="mx-1 rounded bg-muted px-1.5 py-0.5 text-xs">New-Api-User</code>
          请求头，二者缺一不可。
        </p>
      </div>

      <form onSubmit={submit} className="rounded-md border bg-white p-5 shadow-sm sm:p-7">
        <div className="space-y-5">
          <label className="block space-y-2 text-sm font-semibold">
            备注名（可选）
            <div className="relative">
              <Tag className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-10"
                name="name"
                placeholder="例如：主力号 / 小号1"
                autoComplete="off"
                maxLength={128}
              />
            </div>
          </label>

          <label className="block space-y-2 text-sm font-semibold">
            New-Api-User
            <div className="relative">
              <Hash className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-10 font-data"
                name="apiUser"
                required
                placeholder="例如：12345"
                autoComplete="off"
                inputMode="numeric"
              />
            </div>
            <p className="text-xs font-normal text-muted-foreground">
              浏览器 Network 面板里任意已登录 API 请求的请求头
              <code className="mx-1">New-Api-User</code>
              。
            </p>
          </label>

          <label className="block space-y-2 text-sm font-semibold">
            Session Cookie
            <div className="relative">
              <KeyRound className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
              <textarea
                name="session"
                required
                rows={5}
                placeholder="粘贴 session 值，或完整 session=... 字符串"
                className="min-h-[120px] w-full rounded-md border bg-white px-10 py-3 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          </label>
        </div>

        <div className="mt-5 rounded-sm border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-5 text-sky-900">
          <p className="font-semibold">如何获取凭证</p>
          <ol className="mt-1 list-decimal space-y-1 pl-4">
            <li>浏览器登录 https://anyrouter.top</li>
            <li>
              Application → Cookies → 复制
              <code className="mx-1">session</code>
              的 Value
            </li>
            <li>
              Network → 任意 XHR 请求 → Request Headers 复制
              <code className="mx-1">New-Api-User</code>
            </li>
          </ol>
        </div>

        {error && (
          <p role="alert" className="mt-5 rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        {loading && (
          <div className="mt-5 flex items-center gap-3 rounded-sm border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            <div>
              <p className="font-semibold">正在验证凭证...</p>
              <p className="text-xs text-emerald-700">会请求 AnyRouter 用户资料接口确认 session 与 New-Api-User。</p>
            </div>
          </div>
        )}

        <div className="mt-7 flex justify-end gap-2">
          <Button asChild type="button" variant="outline">
            <Link href="/accounts">取消</Link>
          </Button>
          <Button disabled={loading}>
            {loading && <LoaderCircle className="h-4 w-4 animate-spin" />}
            {loading ? "正在验证" : "验证并添加"}
          </Button>
        </div>
      </form>
    </div>
  );
}
