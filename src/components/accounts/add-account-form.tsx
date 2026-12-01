"use client";

import { ArrowLeft, KeyRound, LoaderCircle, Tag } from "lucide-react";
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
    const accessToken = String(data.get("accessToken") ?? "").trim();
    try {
      await apiFetch("/api/accounts", {
        method: "POST",
        body: JSON.stringify({
          name: name || undefined,
          accessToken,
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
        <h1 className="text-2xl font-bold sm:text-3xl">添加 AnyRouter 访问令牌</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          使用 AnyRouter 个人访问令牌（以
          <code className="mx-1 rounded bg-muted px-1.5 py-0.5 text-xs">nap_</code>
          开头）鉴权，不再需要复制 Cookie 或 New-Api-User。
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
            访问令牌（Personal Access Token）
            <div className="relative">
              <KeyRound className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
              <textarea
                name="accessToken"
                required
                rows={4}
                placeholder="粘贴以 nap_ 开头的访问令牌（也支持 Bearer nap_...）"
                className="min-h-[112px] w-full rounded-md border bg-white px-10 py-3 font-data text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          </label>
        </div>

        <div className="mt-5 rounded-sm border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-5 text-sky-900">
          <p className="font-semibold">如何获取访问令牌</p>
          <ol className="mt-1 list-decimal space-y-1 pl-4">
            <li>浏览器登录 https://anyrouter.top，进入控制台「安全 → 访问令牌（Access tokens）」</li>
            <li>
              创建令牌并勾选权限：
              <code className="mx-1">profile:read</code>、
              <code className="mx-1">wallet:read</code>、
              <code className="mx-1">wallet:write</code>
            </li>
            <li>有效期建议选择 1 年或永不过期，创建后立即复制以 <code className="mx-1">nap_</code> 开头的令牌</li>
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
              <p className="font-semibold">正在验证访问令牌...</p>
              <p className="text-xs text-emerald-700">会请求 AnyRouter 用户资料接口确认令牌有效性与权限。</p>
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
