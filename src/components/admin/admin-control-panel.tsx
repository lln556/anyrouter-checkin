"use client";

import { LoaderCircle, Network, UserCheck, UserX } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/client-api";
import type { PendingUserView, ProxySettingView } from "@/lib/client-types";
import { formatDateTime } from "@/lib/format";

type ProxyResponse = { setting: ProxySettingView };
type PendingUsersResponse = { users: PendingUserView[] };

function sourceLabel(source: ProxySettingView["source"]) {
  if (source === "database") return "后台设置";
  if (source === "env") return ".env";
  if (source === "disabled") return "已禁用";
  return "未配置";
}

export function AdminControlPanel() {
  const [proxy, setProxy] = useState<ProxySettingView | null>(null);
  const [proxyUrl, setProxyUrl] = useState("");
  const [users, setUsers] = useState<PendingUserView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  async function load() {
    setLoading(true);
    try {
      const [proxyData, usersData] = await Promise.all([
        apiFetch<ProxyResponse>("/api/admin/settings/proxy"),
        apiFetch<PendingUsersResponse>("/api/admin/users"),
      ]);
      setProxy(proxyData.setting);
      setProxyUrl(proxyData.setting.configuredProxyUrl ?? "");
      setUsers(usersData.users);
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "管理员设置加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function saveProxy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("proxy");
    try {
      const data = await apiFetch<ProxyResponse>("/api/admin/settings/proxy", {
        method: "PUT",
        body: JSON.stringify({ proxyUrl }),
      });
      setProxy(data.setting);
      setProxyUrl(data.setting.configuredProxyUrl ?? "");
      setMessage("代理设置已保存，新浏览器会话将使用该配置。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "代理设置保存失败");
    } finally {
      setBusy(null);
    }
  }

  async function reviewUser(userId: number, action: "approve" | "reject") {
    setBusy(`${action}-${userId}`);
    try {
      await apiFetch(`/api/admin/users/${userId}/approval`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      setUsers((current) => current.filter((user) => user.id !== userId));
      setMessage(action === "approve" ? "注册申请已通过。" : "注册申请已拒绝。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "审批操作失败");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
      <section className="rounded-md border bg-white p-4 shadow-sm">
        <div className="mb-4 flex items-start gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
            <Network className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">本机代理地址</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              用于添加或刷新 AnyRouter 账号。留空保存会禁用代理；未设置时使用 .env 的 PROXY_URL。
            </p>
          </div>
        </div>
        <form className="space-y-3" onSubmit={saveProxy}>
          <Input
            value={proxyUrl}
            onChange={(event) => setProxyUrl(event.target.value)}
            placeholder="http://127.0.0.1:7897"
            inputMode="url"
            disabled={loading || busy === "proxy"}
            className="font-data"
          />
          <div className="flex flex-col gap-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <span className="break-all">
              当前生效：{proxy?.effectiveProxyUrl ?? "不使用代理"} · 来源：{proxy ? sourceLabel(proxy.source) : "加载中"}
            </span>
            <Button size="sm" disabled={loading || busy === "proxy"}>
              {busy === "proxy" && <LoaderCircle className="h-4 w-4 animate-spin" />}
              保存代理
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-md border bg-white p-4 shadow-sm">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">注册审批</h2>
            <p className="mt-1 text-xs text-muted-foreground">普通用户提交注册后，需要管理员通过才可登录。</p>
          </div>
          <span className="font-data rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
            {users.length} 个待处理
          </span>
        </div>
        {loading ? (
          <p className="text-sm text-muted-foreground">正在加载审批列表...</p>
        ) : users.length === 0 ? (
          <p className="rounded-sm border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
            暂无待审批注册。
          </p>
        ) : (
          <div className="space-y-2">
            {users.map((user) => (
              <div key={user.id} className="flex items-center justify-between gap-3 rounded-sm border px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{user.username}</p>
                  <p className="font-data mt-0.5 text-xs text-muted-foreground">{formatDateTime(user.createdAt)}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => void reviewUser(user.id, "reject")}
                  >
                    {busy === `reject-${user.id}` ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <UserX className="h-4 w-4" />}
                    拒绝
                  </Button>
                  <Button size="sm" disabled={busy !== null} onClick={() => void reviewUser(user.id, "approve")}>
                    {busy === `approve-${user.id}` ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
                    通过
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {message && <p className="mt-3 rounded-sm bg-muted px-3 py-2 text-xs text-muted-foreground">{message}</p>}
      </section>
    </div>
  );
}
