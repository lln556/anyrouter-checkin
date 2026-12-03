"use client";

import { Clock, LoaderCircle, Network, UserCheck, UserX } from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { apiFetch } from "@/lib/client-api";
import type {
  CheckinScheduleView,
  DailyRetryStateView,
  PendingUserView,
  ProxySettingView,
} from "@/lib/client-types";
import { formatDateTime } from "@/lib/format";
import { MihomoSettingsPanel } from "./mihomo-settings-panel";

type ProxyResponse = { setting: ProxySettingView };
type ScheduleResponse = {
  setting: CheckinScheduleView;
  retryState?: DailyRetryStateView;
};
type PendingUsersResponse = { users: PendingUserView[] };
const SCHEDULE_UPDATED_EVENT = "checkin-schedule-updated";

function sourceLabel(source: ProxySettingView["source"]) {
  if (source === "database") return "后台设置";
  if (source === "env") return ".env";
  if (source === "disabled") return "已禁用";
  return "未配置";
}

export function AdminControlPanel() {
  const [proxy, setProxy] = useState<ProxySettingView | null>(null);
  const [proxyUrl, setProxyUrl] = useState("");
  const [schedule, setSchedule] = useState<CheckinScheduleView | null>(null);
  const [scheduleMode, setScheduleMode] = useState<"daily" | "interval">("daily");
  const [dailyTime, setDailyTime] = useState("00:05");
  const [intervalHours, setIntervalHours] = useState(6);
  const [retryEnabled, setRetryEnabled] = useState(true);
  const [retryMinMinutes, setRetryMinMinutes] = useState("30");
  const [retryMaxMinutes, setRetryMaxMinutes] = useState("120");
  const [retryRangeInvalid, setRetryRangeInvalid] = useState(false);
  const [retryState, setRetryState] = useState<DailyRetryStateView | null>(null);
  const [users, setUsers] = useState<PendingUserView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const applyScheduleResponse = useCallback((scheduleData: ScheduleResponse) => {
    setSchedule(scheduleData.setting);
    setScheduleMode(scheduleData.setting.mode);
    if (scheduleData.setting.mode === "daily") setDailyTime(scheduleData.setting.time);
    if (scheduleData.setting.mode === "interval") setIntervalHours(scheduleData.setting.intervalHours);
    setRetryEnabled(scheduleData.setting.dailyRetry.enabled);
    setRetryMinMinutes(String(scheduleData.setting.dailyRetry.minMinutes));
    setRetryMaxMinutes(String(scheduleData.setting.dailyRetry.maxMinutes));
    setRetryRangeInvalid(false);
    setRetryState(scheduleData.retryState ?? null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [proxyData, scheduleData, usersData] = await Promise.all([
        apiFetch<ProxyResponse>("/api/admin/settings/proxy"),
        apiFetch<ScheduleResponse>("/api/admin/settings/schedule"),
        apiFetch<PendingUsersResponse>("/api/admin/users"),
      ]);
      setProxy(proxyData.setting);
      setProxyUrl(proxyData.setting.configuredProxyUrl ?? "");
      applyScheduleResponse(scheduleData);
      setUsers(usersData.users);
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "管理员设置加载失败");
    } finally {
      setLoading(false);
    }
  }, [applyScheduleResponse]);

  useEffect(() => {
    void load();
  }, [load]);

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

  async function saveSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fallbackMin = schedule?.dailyRetry.minMinutes ?? 30;
    const fallbackMax = schedule?.dailyRetry.maxMinutes ?? 120;
    const minMinutes = retryEnabled ? Number(retryMinMinutes) : fallbackMin;
    const maxMinutes = retryEnabled ? Number(retryMaxMinutes) : fallbackMax;

    if (
      retryEnabled &&
      (!Number.isInteger(minMinutes) ||
        !Number.isInteger(maxMinutes) ||
        minMinutes < 1 ||
        maxMinutes > 720 ||
        minMinutes > maxMinutes)
    ) {
      setRetryRangeInvalid(true);
      setMessage("定时任务重试等待范围无效，需在 1 到 720 分钟之间且最小值不大于最大值");
      document.getElementById("daily-retry-min")?.focus();
      return;
    }

    setRetryRangeInvalid(false);
    setBusy("schedule");
    try {
      const dailyRetry = { enabled: retryEnabled, minMinutes, maxMinutes };
      const data = await apiFetch<ScheduleResponse>("/api/admin/settings/schedule", {
        method: "PUT",
        body: JSON.stringify(
          scheduleMode === "daily"
            ? { mode: "daily", time: dailyTime, dailyRetry }
            : { mode: "interval", intervalHours, dailyRetry },
        ),
      });
      applyScheduleResponse(data);
      window.dispatchEvent(new Event(SCHEDULE_UPDATED_EVENT));
      setMessage("签到定时任务已保存，并已重新加载运行时计划。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "定时任务保存失败");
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
    <>
    <MihomoSettingsPanel />
    <div className="mb-6 grid gap-4 xl:grid-cols-3">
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
        <div className="mb-4 flex items-start gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
            <Clock className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">签到定时任务</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              按上海时区执行全平台启用账号，可设置每天固定时间或自然时间间隔。
            </p>
          </div>
        </div>
        <form className="space-y-3" onSubmit={saveSchedule}>
          <div className="grid grid-cols-2 gap-2 rounded-md bg-muted p-1">
            <button
              type="button"
              className={`h-9 rounded-sm text-sm font-semibold transition-colors ${
                scheduleMode === "daily" ? "bg-white text-foreground shadow-sm" : "text-muted-foreground"
              }`}
              disabled={loading || busy === "schedule"}
              onClick={() => setScheduleMode("daily")}
            >
              每天
            </button>
            <button
              type="button"
              className={`h-9 rounded-sm text-sm font-semibold transition-colors ${
                scheduleMode === "interval" ? "bg-white text-foreground shadow-sm" : "text-muted-foreground"
              }`}
              disabled={loading || busy === "schedule"}
              onClick={() => setScheduleMode("interval")}
            >
              间隔
            </button>
          </div>
          {scheduleMode === "daily" ? (
            <Input
              type="time"
              value={dailyTime}
              onChange={(event) => setDailyTime(event.target.value)}
              disabled={loading || busy === "schedule"}
              className="font-data"
            />
          ) : (
            <label className="block text-xs text-muted-foreground">
              间隔小时
              <select
                className="font-data mt-1 h-11 w-full rounded-md border bg-white px-3 text-sm text-foreground shadow-sm"
                value={intervalHours}
                disabled={loading || busy === "schedule"}
                onChange={(event) => setIntervalHours(Number(event.target.value))}
              >
                {[1, 2, 3, 4, 6, 8, 12, 24].map((value) => (
                  <option key={value} value={value}>
                    每 {value} 小时
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="space-y-3 rounded-md border bg-muted/25 p-3">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="daily-retry-enabled" className="cursor-pointer text-xs font-semibold">
                未成功时自动重试
              </label>
              <Switch
                id="daily-retry-enabled"
                checked={retryEnabled}
                disabled={loading || busy === "schedule"}
                onCheckedChange={(checked) => {
                  setRetryEnabled(checked);
                  if (!checked) setRetryRangeInvalid(false);
                }}
              />
            </div>
            <p id="daily-retry-help" className="text-[11px] leading-4 text-muted-foreground">
              当日有启用账号未签到成功时，按设定的分钟范围随机等待并仅重试未成功账号，直到全部成功或当日结束。
            </p>
            {retryEnabled && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="daily-retry-min" className="block text-xs text-muted-foreground">
                    最小等待（分钟）
                  </label>
                  <Input
                    id="daily-retry-min"
                    name="retryMinMinutes"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={720}
                    step={1}
                    required
                    aria-describedby="daily-retry-help"
                    aria-invalid={retryRangeInvalid || undefined}
                    value={retryMinMinutes}
                    onChange={(event) => {
                      setRetryMinMinutes(event.target.value);
                      setRetryRangeInvalid(false);
                    }}
                    disabled={loading || busy === "schedule"}
                    className="font-data mt-1"
                  />
                </div>
                <div>
                  <label htmlFor="daily-retry-max" className="block text-xs text-muted-foreground">
                    最大等待（分钟）
                  </label>
                  <Input
                    id="daily-retry-max"
                    name="retryMaxMinutes"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={720}
                    step={1}
                    required
                    aria-describedby="daily-retry-help"
                    aria-invalid={retryRangeInvalid || undefined}
                    value={retryMaxMinutes}
                    onChange={(event) => {
                      setRetryMaxMinutes(event.target.value);
                      setRetryRangeInvalid(false);
                    }}
                    disabled={loading || busy === "schedule"}
                    className="font-data mt-1"
                  />
                </div>
              </div>
            )}
            {retryState?.status === "scheduled" && retryState.nextRetryAt && (
              <p className="font-data text-xs text-muted-foreground">
                下次重试：{formatDateTime(retryState.nextRetryAt)}（待重试 {retryState.pendingAccountCount} 个）
              </p>
            )}
          </div>
          <div className="flex flex-col gap-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <span className="font-data break-all">
              当前：{schedule?.cronExpression ?? "加载中"} · {schedule?.source === "database" ? "后台设置" : "默认"}
            </span>
            <Button size="sm" disabled={loading || busy === "schedule"}>
              {busy === "schedule" && <LoaderCircle className="h-4 w-4 animate-spin" />}
              保存计划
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
        {message && (
          <p role="status" className="mt-3 rounded-sm bg-muted px-3 py-2 text-xs text-muted-foreground">
            {message}
          </p>
        )}
      </section>
    </div>
    </>
  );
}
