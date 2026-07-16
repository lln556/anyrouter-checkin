import fs from "node:fs";
import path from "node:path";

import { eq } from "drizzle-orm";
import { stringify } from "yaml";

import { db } from "./db";
import { systemSettings } from "./db/schema";
import { decrypt, encrypt } from "./encryption";
import { maskWebhookUrl } from "./webhook";
import { now } from "./utils";

const SUBSCRIPTION_KEY = "mihomo_subscription_url";
const ENABLED_KEY = "mihomo_enabled";
const MAX_RETRIES_KEY = "mihomo_max_retries";
const GROUP_NAME = "ANYROUTER";
const PROVIDER_NAME = "subscription";

export type MihomoSettings = {
  enabled: boolean;
  subscriptionUrl: string | null;
  maxRetries: number;
};

export type MihomoNode = {
  name: string;
  type: string | null;
  alive: boolean | null;
  delayMs: number | null;
};

export type MihomoRuntimeStatus = {
  available: boolean;
  currentNode: string | null;
  currentNodeType: string | null;
  nodeCount: number;
  nodes: MihomoNode[];
  error: string | null;
};

type ControllerOptions = {
  baseUrl?: string;
  secret?: string;
  fetchImpl?: typeof fetch;
  configPath?: string;
};

function settingValue(key: string) {
  return db
    .select({ value: systemSettings.value })
    .from(systemSettings)
    .where(eq(systemSettings.key, key))
    .get()?.value ?? null;
}

function setSetting(key: string, value: string) {
  db.insert(systemSettings)
    .values({ key, value, updatedAt: now() })
    .onConflictDoUpdate({ target: systemSettings.key, set: { value, updatedAt: now() } })
    .run();
}

export function validateSubscriptionUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 4096) throw new Error("订阅链接不能为空或超过 4096 字符");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("订阅链接格式无效");
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error("订阅链接必须是不含用户名密码的 HTTP/HTTPS 地址");
  }
  return trimmed;
}

export function normalizeMaxRetries(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 5) {
    throw new Error("风控重试次数必须是 0 到 5 的整数");
  }
  return value;
}

export function getMihomoSettings(): MihomoSettings {
  const encryptedUrl = settingValue(SUBSCRIPTION_KEY);
  let subscriptionUrl: string | null = null;
  if (encryptedUrl) subscriptionUrl = decrypt(encryptedUrl);
  const retryValue = Number(settingValue(MAX_RETRIES_KEY) ?? "1");
  return {
    enabled: settingValue(ENABLED_KEY) === "true",
    subscriptionUrl,
    maxRetries: Number.isInteger(retryValue) && retryValue >= 0 && retryValue <= 5 ? retryValue : 1,
  };
}

export function saveMihomoSettings(settings: MihomoSettings) {
  if (settings.enabled && !settings.subscriptionUrl) {
    throw new Error("启用容器代理前必须配置订阅链接");
  }
  const subscriptionUrl = settings.subscriptionUrl
    ? validateSubscriptionUrl(settings.subscriptionUrl)
    : null;
  const maxRetries = normalizeMaxRetries(settings.maxRetries);
  db.transaction(() => {
    setSetting(SUBSCRIPTION_KEY, subscriptionUrl ? encrypt(subscriptionUrl) : "");
    setSetting(ENABLED_KEY, settings.enabled ? "true" : "false");
    setSetting(MAX_RETRIES_KEY, String(maxRetries));
  });
}

export function buildMihomoConfig(
  settings: MihomoSettings,
  options: { controllerSecret?: string } = {},
) {
  const config: Record<string, unknown> = {
    "mixed-port": 7890,
    "allow-lan": true,
    "bind-address": "0.0.0.0",
    mode: "rule",
    "log-level": "warning",
    ipv6: false,
    "external-controller": "0.0.0.0:9090",
    secret: options.controllerSecret ?? "",
    "unified-delay": true,
    "tcp-concurrent": true,
  };
  if (settings.enabled && settings.subscriptionUrl) {
    config["proxy-providers"] = {
      [PROVIDER_NAME]: {
        type: "http",
        url: settings.subscriptionUrl,
        path: `./providers/${PROVIDER_NAME}.yaml`,
        interval: 3600,
        "health-check": {
          enable: true,
          url: "https://www.gstatic.com/generate_204",
          interval: 300,
          lazy: true,
        },
      },
    };
    config["proxy-groups"] = [{ name: GROUP_NAME, type: "select", use: [PROVIDER_NAME] }];
  } else {
    config["proxy-groups"] = [{ name: GROUP_NAME, type: "select", proxies: ["DIRECT"] }];
  }
  config.rules = [`MATCH,${GROUP_NAME}`];
  return stringify(config, { lineWidth: 0 });
}

export function writeMihomoConfig(settings: MihomoSettings = getMihomoSettings()) {
  const configPath = process.env.MIHOMO_CONFIG_PATH;
  if (!configPath) return null;
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const temporaryPath = `${configPath}.${process.pid}.tmp`;
  fs.writeFileSync(
    temporaryPath,
    buildMihomoConfig(settings, { controllerSecret: process.env.MIHOMO_SECRET }),
    { encoding: "utf8", mode: 0o600 },
  );
  fs.renameSync(temporaryPath, configPath);
  return configPath;
}

export function createMihomoController(options: ControllerOptions = {}) {
  const baseUrl = (options.baseUrl ?? process.env.MIHOMO_CONTROLLER_URL ?? "").replace(/\/$/, "");
  const secret = options.secret ?? process.env.MIHOMO_SECRET ?? "";
  const fetchImpl = options.fetchImpl ?? fetch;
  const controllerConfigPath =
    options.configPath ?? process.env.MIHOMO_CONTROLLER_CONFIG_PATH ?? "/root/.config/mihomo/config.yaml";

  async function request<T>(pathname: string, init: RequestInit = {}) {
    if (!baseUrl) throw new Error("Mihomo 控制器未配置");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetchImpl(`${baseUrl}${pathname}`, {
        ...init,
        signal: controller.signal,
        headers: {
          ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
      });
      if (!response.ok) throw new Error(`Mihomo 控制器返回 HTTP ${response.status}`);
      if (response.status === 204) return null as T;
      return await response.json() as T;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw new Error("Mihomo 控制器请求超时");
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function nodes() {
    const [group, provider] = await Promise.all([
      request<{ now?: string; all?: string[] }>(`/proxies/${encodeURIComponent(GROUP_NAME)}`),
      request<{ proxies?: Array<{
        name?: string;
        type?: string;
        alive?: boolean;
        history?: Array<{ delay?: number }>;
      }> }>(
        `/providers/proxies/${encodeURIComponent(PROVIDER_NAME)}`,
      ).catch(() => ({ proxies: [] })),
    ]);
    const metadata = new Map(
      (provider.proxies ?? []).flatMap((node) =>
        node.name ? [[node.name, node] as const] : []),
    );
    const candidates = (group.all ?? [])
      .filter((name) => name !== "DIRECT" && name !== "REJECT")
      .map((name): MihomoNode => {
        const node = metadata.get(name);
        const delay = node?.history?.at(-1)?.delay;
        return {
          name,
          type: node?.type ?? null,
          alive: node?.alive ?? null,
          delayMs: typeof delay === "number" && delay > 0 ? delay : null,
        };
      });
    return { current: group.now ?? null, nodes: candidates };
  }

  async function selectNode(name: string) {
    await request<null>(`/proxies/${encodeURIComponent(GROUP_NAME)}`, {
      method: "PUT",
      body: JSON.stringify({ name }),
    });
  }

  return {
    async reload() {
      return request<null>("/configs?force=true", {
        method: "PUT",
        body: JSON.stringify({ path: controllerConfigPath }),
      });
    },
    async refreshProvider() {
      await request<null>(`/providers/proxies/${encodeURIComponent(PROVIDER_NAME)}`, { method: "PUT" });
      return nodes();
    },
    nodes,
    async currentNode() {
      const state = await nodes();
      return state.nodes.find((node) => node.name === state.current) ?? (
        state.current ? { name: state.current, type: null, alive: null, delayMs: null } : null
      );
    },
    async testNodes(timeoutMs = 5_000) {
      const state = await nodes();
      const testUrl = "https://www.gstatic.com/generate_204";
      const delays = await request<Record<string, number>>(
        `/group/${encodeURIComponent(GROUP_NAME)}/delay?timeout=${timeoutMs}&url=${encodeURIComponent(testUrl)}`,
      );
      return state.nodes.map((node): MihomoNode => {
        const delay = delays[node.name];
        const delayMs = typeof delay === "number" && Number.isFinite(delay) && delay > 0
          ? Math.round(delay)
          : null;
        return { ...node, alive: delayMs !== null, delayMs };
      });
    },
    selectNode,
    async selectNextNode() {
      const state = await nodes();
      const candidates = state.nodes.filter((node) => node.alive !== false);
      if (candidates.length < 2) throw new Error("没有可切换的健康 Mihomo 节点");
      const currentIndex = candidates.findIndex((node) => node.name === state.current);
      const next = candidates[(currentIndex + 1 + candidates.length) % candidates.length]!;
      await selectNode(next.name);
      return next;
    },
  };
}

export async function getMihomoRuntimeStatus(): Promise<MihomoRuntimeStatus> {
  try {
    const state = await createMihomoController().nodes();
    const current = state.nodes.find((node) => node.name === state.current);
    return {
      available: true,
      currentNode: state.current,
      currentNodeType: current?.type ?? null,
      nodeCount: state.nodes.length,
      nodes: state.nodes,
      error: null,
    };
  } catch (error) {
    return {
      available: false,
      currentNode: null,
      currentNodeType: null,
      nodeCount: 0,
      nodes: [],
      error: error instanceof Error ? error.message : "Mihomo 状态读取失败",
    };
  }
}

export async function applyMihomoSettings(settings: MihomoSettings) {
  saveMihomoSettings(settings);
  writeMihomoConfig(settings);
  const controller = createMihomoController();
  try {
    await controller.reload();
    if (settings.enabled) await controller.refreshProvider();
  } catch {
    // On first Compose startup the sidecar may still be waiting for this config file.
  }
}

export async function ensureMihomoRuntimeConfig() {
  writeMihomoConfig();
}

export function getMihomoSettingsView(settings: MihomoSettings) {
  return {
    enabled: settings.enabled,
    configured: Boolean(settings.subscriptionUrl),
    maskedSubscriptionUrl: settings.subscriptionUrl ? maskWebhookUrl(settings.subscriptionUrl) : null,
    maxRetries: settings.maxRetries,
  };
}

export function getManagedProxyUrl(settings: MihomoSettings = getMihomoSettings()) {
  return settings.enabled && settings.subscriptionUrl
    ? process.env.MIHOMO_PROXY_URL ?? "http://mihomo:7890"
    : null;
}
