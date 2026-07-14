"use client";

import { ArrowLeft, Eye, EyeOff, LoaderCircle, LockKeyhole, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/client-api";

export function AddAccountForm() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      await apiFetch("/api/accounts", { method: "POST", body: JSON.stringify({ username: data.get("username"), password: data.get("password") }) });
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
      <Button asChild variant="ghost" size="sm" className="mb-5 -ml-3"><Link href="/accounts"><ArrowLeft className="h-4 w-4" />返回账号列表</Link></Button>
      <div className="mb-7"><p className="mb-2 text-xs font-bold uppercase text-primary">New credential</p><h1 className="text-2xl font-bold sm:text-3xl">添加 AnyRouter 账号</h1><p className="mt-2 text-sm text-muted-foreground">系统会立即登录 AnyRouter 验证凭证并获取 session。</p></div>
      <form onSubmit={submit} className="rounded-md border bg-white p-5 shadow-sm sm:p-7">
        <div className="space-y-5">
          <label className="block space-y-2 text-sm font-semibold">AnyRouter 用户名<div className="relative"><UserRound className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" /><Input className="pl-10" name="username" autoComplete="username" required /></div></label>
          <label className="block space-y-2 text-sm font-semibold">AnyRouter 密码<div className="relative"><LockKeyhole className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" /><Input className="px-10" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required /><button type="button" className="absolute right-2 top-2 grid h-7 w-7 place-items-center text-muted-foreground hover:text-foreground" aria-label={showPassword ? "隐藏密码" : "显示密码"} onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div></label>
        </div>
        {error && <p role="alert" className="mt-5 rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {loading && <div className="mt-5 flex items-center gap-3 rounded-sm border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><LoaderCircle className="h-4 w-4 animate-spin" /><div><p className="font-semibold">正在登录 AnyRouter...</p><p className="text-xs text-emerald-700">WAF 验证通常需要数秒。</p></div></div>}
        <div className="mt-7 flex justify-end gap-2"><Button asChild type="button" variant="outline"><Link href="/accounts">取消</Link></Button><Button disabled={loading}>{loading && <LoaderCircle className="h-4 w-4 animate-spin" />}{loading ? "正在验证" : "验证并添加"}</Button></div>
      </form>
    </div>
  );
}
