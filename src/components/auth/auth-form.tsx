"use client";

import { LoaderCircle, LockKeyhole, Router, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/client-api";
import { useAuth } from "./auth-provider";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const { refresh } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setError("");
    setSuccess("");
    const data = new FormData(form);
    const password = String(data.get("password") ?? "");
    if (mode === "register" && password !== String(data.get("confirmPassword") ?? "")) {
      setError("两次输入的密码不一致");
      return;
    }
    setLoading(true);
    try {
      const result = await apiFetch<{ message?: string }>(`/api/auth/${mode}`, {
        method: "POST",
        body: JSON.stringify({ username: data.get("username"), password }),
      });
      if (mode === "register") {
        setSuccess(result.message ?? "注册申请已提交，等待管理员审批");
        form.reset();
        return;
      }
      await refresh();
      router.replace("/");
      router.refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "登录失败");
    } finally {
      setLoading(false);
    }
  }

  const isLogin = mode === "login";
  return (
    <main className="grid min-h-screen place-items-center bg-[#edf2ef] px-4 py-10">
      <div className="w-full max-w-[420px]">
        <div className="mb-7 flex items-center justify-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-md bg-[#13201c] text-white">
            <Router className="h-6 w-6" />
          </div>
          <div>
            <p className="text-lg font-bold leading-tight">AnyRouter 签到台</p>
            <p className="text-xs text-muted-foreground">Account operations console</p>
          </div>
        </div>
        <section className="rounded-md border bg-white p-6 shadow-[0_16px_48px_rgba(24,48,39,0.10)] sm:p-8">
          <div className="mb-7">
            <h1 className="text-2xl font-bold">{isLogin ? "登录控制台" : "创建平台账号"}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {isLogin ? "使用平台用户名继续。" : "提交注册申请，管理员审批通过后即可登录。"}
            </p>
          </div>
          <form className="space-y-5" onSubmit={submit}>
            <label className="block space-y-2 text-sm font-semibold">
              用户名
              <div className="relative">
                <UserRound className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                <Input className="pl-10" name="username" autoComplete="username" required minLength={3} />
              </div>
            </label>
            <label className="block space-y-2 text-sm font-semibold">
              密码
              <div className="relative">
                <LockKeyhole className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                <Input className="pl-10" name="password" type="password" autoComplete={isLogin ? "current-password" : "new-password"} required minLength={isLogin ? 1 : 8} />
              </div>
            </label>
            {!isLogin && (
              <label className="block space-y-2 text-sm font-semibold">
                确认密码
                <Input name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} />
              </label>
            )}
            {error && <p role="alert" className="rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            {success && <p role="status" className="rounded-sm border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{success}</p>}
            <Button className="w-full" size="lg" disabled={loading}>
              {loading && <LoaderCircle className="h-4 w-4 animate-spin" />}
              {loading ? "处理中..." : isLogin ? "登录" : "提交注册申请"}
            </Button>
          </form>
          <p className="mt-6 text-center text-sm text-muted-foreground">
            {isLogin ? "还没有平台账号？" : "已经有平台账号？"}{" "}
            <Link className="font-semibold text-primary hover:underline" href={isLogin ? "/register" : "/login"}>
              {isLogin ? "立即注册" : "返回登录"}
            </Link>
          </p>
        </section>
      </div>
    </main>
  );
}
