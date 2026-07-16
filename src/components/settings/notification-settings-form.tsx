"use client";

import { Bell, LoaderCircle, Save, Send, Trash2 } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { apiFetch } from "@/lib/client-api";
import type { NotificationSettingView } from "@/lib/client-types";

type SettingsResponse = { setting: NotificationSettingView };
type Action = "save" | "test" | "delete" | null;

const providerLabels: Record<NonNullable<NotificationSettingView["provider"]>, string> = {
  generic: "通用 Webhook",
  serverchan: "Server 酱",
  wecom: "企业微信",
};

const emptySetting: NotificationSettingView = {
  configured: false,
  enabled: false,
  provider: null,
  maskedUrl: null,
};

function providerLabel(provider: NotificationSettingView["provider"]) {
  return provider ? providerLabels[provider] : "未识别";
}

export function NotificationSettingsForm() {
  const [setting, setSetting] = useState<NotificationSettingView | null>(null);
  const [url, setUrl] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [action, setAction] = useState<Action>(null);

  const loading = setting === null;
  const busy = action !== null;
  const trimmedUrl = url.trim();

  useEffect(() => {
    let alive = true;

    async function load() {
      try {
        const data = await apiFetch<SettingsResponse>("/api/notification-settings");
        if (!alive) return;
        setSetting(data.setting);
        setEnabled(data.setting.configured ? data.setting.enabled : true);
      } catch (error) {
        if (!alive) return;
        setSetting(emptySetting);
        setEnabled(true);
        toast.error(error instanceof Error ? error.message : "通知设置加载失败");
      }
    }

    load();
    return () => {
      alive = false;
    };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAction("save");
    try {
      const data = await apiFetch<SettingsResponse>("/api/notification-settings", {
        method: "PUT",
        body: JSON.stringify({ url: trimmedUrl || undefined, enabled }),
      });
      setSetting(data.setting);
      setEnabled(data.setting.configured ? data.setting.enabled : true);
      setUrl("");
      toast.success("通知设置已保存");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "通知设置保存失败");
    } finally {
      setAction(null);
    }
  }

  async function testNotification() {
    if (!trimmedUrl && !setting?.configured) {
      toast.error("请先输入或保存回调地址再测试");
      return;
    }

    setAction("test");
    try {
      await apiFetch("/api/notification-settings/test", {
        method: "POST",
        body: JSON.stringify(trimmedUrl ? { url: trimmedUrl } : {}),
      });
      toast.success("测试通知已发送");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "测试通知发送失败");
    } finally {
      setAction(null);
    }
  }

  async function deleteSetting() {
    if (!window.confirm("确定要删除当前通知设置吗？删除后不会再保留已保存的回调地址。")) return;

    setAction("delete");
    try {
      await apiFetch("/api/notification-settings", { method: "DELETE" });
      setSetting(emptySetting);
      setEnabled(true);
      setUrl("");
      toast.success("通知设置已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "通知设置删除失败");
    } finally {
      setAction(null);
    }
  }

  return (
    <section className="mx-auto max-w-3xl" aria-busy={loading || busy}>
      <div className="mb-7">
        <p className="mb-2 text-xs font-bold uppercase text-primary">Notifications</p>
        <h1 className="text-2xl font-bold sm:text-3xl">通知设置</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          配置签到完成后的 Webhook 通知。已保存的地址只会以脱敏形式展示，不会回填到输入框。
        </p>
      </div>

      <form onSubmit={save} className="rounded-md border bg-white p-5 shadow-sm sm:p-6">
        <div className="flex min-h-[76px] items-start gap-3 rounded-sm border bg-muted/25 px-4 py-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
            <Bell className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">当前配置</p>
            {loading ? (
              <div className="mt-2 space-y-2">
                <div className="h-4 w-40 animate-pulse rounded bg-muted" />
                <div className="h-3 w-64 max-w-full animate-pulse rounded bg-muted" />
              </div>
            ) : setting.configured ? (
              <div className="mt-1 space-y-1">
                <p className="truncate font-data text-sm text-foreground">{setting.maskedUrl ?? "已保存回调地址"}</p>
                <p className="text-xs text-muted-foreground">
                  {providerLabel(setting.provider)} · {setting.enabled ? "已启用" : "已暂停"}
                </p>
              </div>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">尚未保存通知回调地址。</p>
            )}
          </div>
        </div>

        <div className="mt-5 space-y-5">
          <label className="block space-y-2 text-sm font-semibold">
            新回调地址
            <Input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com/webhook"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              disabled={loading || busy}
              className="font-data"
            />
            <span className="block text-xs font-normal text-muted-foreground">
              留空保存时会沿用已保存地址；发送测试会优先使用新输入地址，否则测试已保存地址。
            </span>
          </label>

          <div className="flex items-center justify-between gap-4 rounded-sm border px-4 py-3">
            <div>
              <p className="text-sm font-semibold">启用通知</p>
              <p className="mt-1 text-xs text-muted-foreground">关闭后保留地址，但手动与定时签到均不发送回调。</p>
            </div>
            <Switch
              checked={enabled}
              onCheckedChange={setEnabled}
              disabled={loading || busy}
              aria-label="启用通知"
            />
          </div>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="destructive"
            disabled={loading || busy || !setting.configured}
            onClick={deleteSetting}
          >
            {action === "delete" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            删除
          </Button>

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              disabled={loading || busy || (!trimmedUrl && !setting.configured)}
              onClick={testNotification}
            >
              {action === "test" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              发送测试
            </Button>
            <Button disabled={loading || busy}>
              {action === "save" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              保存设置
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
}
