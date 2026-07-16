"use client";

import {
  CircleAlert,
  CircleCheck,
  Gauge,
  LoaderCircle,
  RefreshCw,
  Router,
  Save,
  Shuffle,
  Trash2,
  Zap,
} from "lucide-react";
import { FormEvent, useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { apiFetch } from "@/lib/client-api";
import type { MihomoRuntimeView, MihomoSettingView } from "@/lib/client-types";

type MihomoResponse = {
  setting: MihomoSettingView;
  runtime: MihomoRuntimeView;
};

type SpeedTestResult = {
  testedAt: string;
  bestNode: string;
  selected: boolean;
  nodes: MihomoRuntimeView["nodes"];
};

type SpeedTestResponse = MihomoResponse & { speedTest: SpeedTestResult };

function DelayBadge({ delayMs }: { delayMs: number | null }) {
  if (delayMs === null) {
    return <Badge className="border-red-200 bg-red-50 text-red-700">超时</Badge>;
  }
  const className = delayMs <= 300
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : delayMs <= 800
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : "border-red-200 bg-red-50 text-red-700";
  return <Badge className={`font-data ${className}`}>{delayMs} ms</Badge>;
}

export function MihomoSettingsPanel() {
  const [setting, setSetting] = useState<MihomoSettingView | null>(null);
  const [runtime, setRuntime] = useState<MihomoRuntimeView | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [subscriptionUrl, setSubscriptionUrl] = useState("");
  const [maxRetries, setMaxRetries] = useState(1);
  const [selectedNode, setSelectedNode] = useState("");
  const [speedTest, setSpeedTest] = useState<SpeedTestResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"save" | "refresh" | "clear" | "node" | "speed" | "auto" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function applyResponse(data: MihomoResponse) {
    setSetting(data.setting);
    setRuntime(data.runtime);
    setEnabled(data.setting.enabled);
    setMaxRetries(data.setting.maxRetries);
    const selectableNodes = data.runtime.nodes.filter((node) => node.alive !== false);
    setSelectedNode(
      selectableNodes.some((node) => node.name === data.runtime.currentNode)
        ? data.runtime.currentNode ?? ""
        : selectableNodes[0]?.name ?? "",
    );
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void apiFetch<MihomoResponse>("/api/admin/settings/mihomo")
      .then((data) => {
        if (!cancelled) applyResponse(data);
      })
      .catch((requestError) => {
        if (!cancelled) {
          setError(requestError instanceof Error ? requestError.message : "Mihomo 设置加载失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("save");
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<MihomoResponse>("/api/admin/settings/mihomo", {
        method: "PUT",
        body: JSON.stringify({
          enabled,
          maxRetries,
          ...(subscriptionUrl.trim() ? { subscriptionUrl: subscriptionUrl.trim() } : {}),
        }),
      });
      applyResponse(data);
      setSpeedTest(null);
      setSubscriptionUrl("");
      setMessage(data.runtime.available ? "Mihomo 设置已生效。" : "设置已保存，Mihomo 容器暂不可用。");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Mihomo 设置保存失败");
    } finally {
      setBusy(null);
    }
  }

  async function refresh() {
    setBusy("refresh");
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<MihomoResponse>("/api/admin/settings/mihomo/refresh", {
        method: "POST",
      });
      applyResponse(data);
      setSpeedTest(null);
      setMessage("订阅和节点状态已刷新。");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "订阅刷新失败");
    } finally {
      setBusy(null);
    }
  }

  async function clearSubscription() {
    setBusy("clear");
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<MihomoResponse>("/api/admin/settings/mihomo", {
        method: "PUT",
        body: JSON.stringify({
          enabled: false,
          clearSubscription: true,
          maxRetries,
        }),
      });
      applyResponse(data);
      setSpeedTest(null);
      setSubscriptionUrl("");
      setMessage("订阅已清除，签到已恢复使用外部代理设置。");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "订阅清除失败");
    } finally {
      setBusy(null);
    }
  }

  async function switchNode() {
    if (!selectedNode) return;
    setBusy("node");
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<MihomoResponse>("/api/admin/settings/mihomo/node", {
        method: "POST",
        body: JSON.stringify({ nodeName: selectedNode }),
      });
      applyResponse(data);
      setMessage("Mihomo 节点已切换。");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Mihomo 节点切换失败");
    } finally {
      setBusy(null);
    }
  }

  async function testSpeed(autoSelect: boolean) {
    setBusy(autoSelect ? "auto" : "speed");
    setError("");
    setMessage("");
    try {
      const data = await apiFetch<SpeedTestResponse>("/api/admin/settings/mihomo/speed-test", {
        method: "POST",
        body: JSON.stringify({ autoSelect }),
      });
      applyResponse(data);
      setSpeedTest(data.speedTest);
      const reachable = data.speedTest.nodes.filter((node) => node.delayMs !== null).length;
      const best = data.speedTest.nodes.find((node) => node.name === data.speedTest.bestNode);
      setMessage(
        autoSelect
          ? `已自动选择最快节点，延迟 ${best?.delayMs ?? "--"} ms。`
          : `测速完成，${reachable} / ${data.speedTest.nodes.length} 个节点可用。`,
      );
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Mihomo 节点测速失败");
    } finally {
      setBusy(null);
    }
  }

  const disabled = loading || busy !== null;
  const displayNodes = speedTest
    ? [...speedTest.nodes].sort((left, right) =>
        (left.delayMs ?? Number.POSITIVE_INFINITY) - (right.delayMs ?? Number.POSITIVE_INFINITY))
    : runtime?.nodes ?? [];
  const currentNode = displayNodes.find((node) => node.name === runtime?.currentNode) ?? null;
  const healthyNodeCount = displayNodes.filter((node) => node.alive !== false).length;

  return (
    <section className="mb-6 overflow-hidden rounded-md border bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b bg-muted/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
            <Router className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">容器代理与风控重试</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {runtime?.available ? (
                <span className="inline-flex items-center gap-1 text-emerald-700">
                  <CircleCheck className="h-3.5 w-3.5" /> 已连接
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-700">
                  <CircleAlert className="h-3.5 w-3.5" /> 未连接
                </span>
              )}
              <span className="font-data truncate">
                {runtime?.currentNode ?? "未选择节点"}
                {runtime?.currentNodeType ? ` · ${runtime.currentNodeType}` : ""}
                {runtime ? ` · ${runtime.nodeCount} 个节点` : ""}
              </span>
            </div>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || !setting?.enabled || !setting.configured}
          onClick={() => void refresh()}
        >
          {busy === "refresh" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          刷新订阅
        </Button>
      </div>

      {loading ? (
        <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_180px_240px]">
          <Skeleton className="h-11" />
          <Skeleton className="h-11" />
          <Skeleton className="h-11" />
        </div>
      ) : (
        <form className="p-4" onSubmit={save}>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_180px_240px] lg:items-end">
            <label className="block min-w-0 text-xs font-medium text-muted-foreground">
              订阅链接
              <Input
                className="font-data mt-1"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={subscriptionUrl}
                onChange={(event) => setSubscriptionUrl(event.target.value)}
                placeholder={setting?.maskedSubscriptionUrl ?? "https://..."}
                disabled={disabled}
              />
            </label>
            <label className="block text-xs font-medium text-muted-foreground">
              风控重试次数
              <select
                className="font-data mt-1 h-11 w-full rounded-md border bg-white px-3 text-sm text-foreground shadow-sm"
                value={maxRetries}
                disabled={disabled}
                onChange={(event) => setMaxRetries(Number(event.target.value))}
              >
                {[0, 1, 2, 3, 4, 5].map((value) => (
                  <option key={value} value={value}>{value} 次</option>
                ))}
              </select>
            </label>
            <div className="flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-md border bg-muted/25 px-3 py-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold">启用 Mihomo</p>
                <p className="mt-0.5 break-words text-[11px] leading-4 text-muted-foreground">
                  {enabled ? "开启 · 403 自动切换节点" : "关闭 · 使用本机代理地址"}
                </p>
              </div>
              <Switch
                checked={enabled}
                disabled={disabled}
                aria-label="启用 Mihomo 容器代理"
                onCheckedChange={setEnabled}
              />
            </div>
          </div>

          {setting?.enabled && setting.configured && (
            <div className="mt-4 grid gap-4 border-t pt-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,460px)] lg:items-end">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">当前节点</p>
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
                  <p className="font-data max-w-full break-all text-sm font-semibold">
                    {runtime?.currentNode ?? "未选择节点"}
                  </p>
                  {runtime?.currentNodeType && (
                    <Badge className="border-neutral-200 bg-neutral-50 text-neutral-600">
                      {runtime.currentNodeType}
                    </Badge>
                  )}
                  {currentNode?.alive === false ? (
                    <Badge className="border-red-200 bg-red-50 text-red-700">不可用</Badge>
                  ) : currentNode?.alive === true ? (
                    <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">健康</Badge>
                  ) : (
                    <Badge className="border-amber-200 bg-amber-50 text-amber-700">状态未知</Badge>
                  )}
                  {currentNode && (currentNode.delayMs !== null || speedTest) && (
                    <DelayBadge delayMs={currentNode.delayMs} />
                  )}
                  <span className="font-data text-xs text-muted-foreground">
                    {healthyNodeCount} / {runtime?.nodeCount ?? 0} 可用
                  </span>
                </div>
              </div>
              <label className="block min-w-0 text-xs font-medium text-muted-foreground">
                切换节点
                <div className="mt-1 flex min-w-0 gap-2">
                  <select
                    className="font-data h-10 min-w-0 flex-1 rounded-md border bg-white px-3 text-sm text-foreground shadow-sm"
                    value={selectedNode}
                    disabled={disabled || healthyNodeCount === 0}
                    onChange={(event) => setSelectedNode(event.target.value)}
                  >
                    {displayNodes.map((node) => (
                      <option key={node.name} value={node.name} disabled={node.alive === false}>
                        {node.name}{node.type ? ` · ${node.type}` : ""}{node.delayMs !== null ? ` · ${node.delayMs} ms` : ""}{node.alive === false ? " · 不可用" : ""}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disabled || !selectedNode || selectedNode === runtime?.currentNode}
                    onClick={() => void switchNode()}
                  >
                    {busy === "node" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Shuffle className="h-4 w-4" />}
                    切换
                  </Button>
                </div>
                <div className="mt-2 flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={disabled || displayNodes.length === 0}
                    onClick={() => void testSpeed(false)}
                  >
                    {busy === "speed" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Gauge className="h-4 w-4" />}
                    测速
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={disabled || displayNodes.length === 0}
                    onClick={() => void testSpeed(true)}
                  >
                    {busy === "auto" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
                    自动选择
                  </Button>
                </div>
              </label>
            </div>
          )}

          <div className="mt-4 flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-xs">
              {setting?.configured ? (
                <div className="flex min-w-0 items-center gap-2">
                  <Badge className="shrink-0 border-emerald-200 bg-emerald-50 text-emerald-700">已配置</Badge>
                  <span className="font-data truncate text-muted-foreground" title={setting.maskedSubscriptionUrl ?? undefined}>
                    {setting.maskedSubscriptionUrl}
                  </span>
                </div>
              ) : (
                <Badge className="border-neutral-200 bg-neutral-50 text-neutral-600">未配置</Badge>
              )}
              {runtime?.error && <p className="mt-2 break-all text-amber-700">{runtime.error}</p>}
              {message && <p className="mt-2 text-emerald-700">{message}</p>}
              {error && <p className="mt-2 text-red-700">{error}</p>}
            </div>
            <div className="flex shrink-0 gap-2">
              {setting?.configured && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => void clearSubscription()}
                >
                  {busy === "clear" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  清除订阅
                </Button>
              )}
              <Button size="sm" disabled={disabled || (enabled && !setting?.configured && !subscriptionUrl.trim())}>
                {busy === "save" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                保存
              </Button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
