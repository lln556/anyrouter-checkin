import { z } from "zod";

import type { AuthUser } from "./auth";
import type { MihomoNode, MihomoRuntimeStatus, MihomoSettings } from "./mihomo";

type Awaitable<T> = T | Promise<T>;

export type MihomoHandlerDependencies = {
  authenticate: (request: Request) => Awaitable<AuthUser | null>;
  getSettings: () => Awaitable<MihomoSettings>;
  applySettings: (settings: MihomoSettings) => Awaitable<void>;
  getRuntimeStatus: () => Awaitable<MihomoRuntimeStatus>;
  getView: (settings: MihomoSettings) => Record<string, unknown>;
  refresh: () => Awaitable<void>;
  testNodes: () => Awaitable<MihomoNode[]>;
  selectNode: (nodeName: string) => Awaitable<void>;
  closeBrowser: () => Awaitable<void>;
};

const updateSchema = z.object({
  enabled: z.boolean(),
  subscriptionUrl: z.string().max(4096).optional().nullable(),
  clearSubscription: z.boolean().optional(),
  maxRetries: z.number().int().min(0).max(5),
}).strict();

const selectNodeSchema = z.object({
  nodeName: z.string().trim().min(1).max(512),
}).strict();

const speedTestSchema = z.object({
  autoSelect: z.boolean().optional().default(false),
}).strict();

function response(data: unknown, status = 200) {
  return Response.json(data, { status });
}

async function requireAdmin(
  authenticate: MihomoHandlerDependencies["authenticate"],
  request: Request,
) {
  const user = await authenticate(request);
  if (!user) return { ok: false as const, response: response({ error: "未登录" }, 401) };
  if (user.role !== "admin") return { ok: false as const, response: response({ error: "无权访问" }, 403) };
  return { ok: true as const, user };
}

export function createMihomoHandlers(dependencies: MihomoHandlerDependencies) {
  const view = async () => {
    const settings = await dependencies.getSettings();
    return {
      setting: dependencies.getView(settings),
      runtime: await dependencies.getRuntimeStatus(),
    };
  };

  return {
    async GET(request: Request) {
      const admin = await requireAdmin(dependencies.authenticate, request);
      if (!admin.ok) return admin.response;
      try {
        return response(await view());
      } catch {
        return response({ error: "Mihomo 设置读取失败" }, 500);
      }
    },

    async PUT(request: Request) {
      const admin = await requireAdmin(dependencies.authenticate, request);
      if (!admin.ok) return admin.response;
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return response({ error: "请求内容不是有效的 JSON" }, 400);
      }
      const parsed = updateSchema.safeParse(body);
      if (!parsed.success) return response({ error: "Mihomo 设置无效" }, 400);
      try {
        const current = await dependencies.getSettings();
        const supplied = parsed.data.subscriptionUrl?.trim();
        const subscriptionUrl = parsed.data.clearSubscription
          ? null
          : supplied
            ? supplied
            : current.subscriptionUrl;
        await dependencies.applySettings({
          enabled: parsed.data.enabled,
          subscriptionUrl,
          maxRetries: parsed.data.maxRetries,
        });
        await dependencies.closeBrowser();
        return response(await view());
      } catch (error) {
        return response({
          error: error instanceof Error ? error.message : "Mihomo 设置更新失败",
        }, 400);
      }
    },

    async refresh(request: Request) {
      const admin = await requireAdmin(dependencies.authenticate, request);
      if (!admin.ok) return admin.response;
      try {
        const settings = await dependencies.getSettings();
        if (!settings.enabled || !settings.subscriptionUrl) {
          return response({ error: "Mihomo 容器代理尚未启用" }, 400);
        }
        await dependencies.refresh();
        await dependencies.closeBrowser();
        return response(await view());
      } catch (error) {
        return response({
          error: error instanceof Error ? error.message : "Mihomo 订阅刷新失败",
        }, 502);
      }
    },

    async selectNode(request: Request) {
      const admin = await requireAdmin(dependencies.authenticate, request);
      if (!admin.ok) return admin.response;
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return response({ error: "请求内容不是有效的 JSON" }, 400);
      }
      const parsed = selectNodeSchema.safeParse(body);
      if (!parsed.success) return response({ error: "Mihomo 节点无效" }, 400);
      try {
        const settings = await dependencies.getSettings();
        if (!settings.enabled || !settings.subscriptionUrl) {
          return response({ error: "Mihomo 容器代理尚未启用" }, 400);
        }
        const runtime = await dependencies.getRuntimeStatus();
        const target = runtime.nodes.find((node) => node.name === parsed.data.nodeName);
        if (!target) return response({ error: "Mihomo 节点不存在" }, 400);
        if (target.alive === false) return response({ error: "Mihomo 节点当前不可用" }, 400);
        await dependencies.selectNode(target.name);
        return response(await view());
      } catch (error) {
        return response({
          error: error instanceof Error ? error.message : "Mihomo 节点切换失败",
        }, 502);
      }
    },

    async speedTest(request: Request) {
      const admin = await requireAdmin(dependencies.authenticate, request);
      if (!admin.ok) return admin.response;
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return response({ error: "请求内容不是有效的 JSON" }, 400);
      }
      const parsed = speedTestSchema.safeParse(body);
      if (!parsed.success) return response({ error: "Mihomo 测速参数无效" }, 400);
      try {
        const settings = await dependencies.getSettings();
        if (!settings.enabled || !settings.subscriptionUrl) {
          return response({ error: "Mihomo 容器代理尚未启用" }, 400);
        }
        const nodes = await dependencies.testNodes();
        const reachable = nodes
          .filter((node): node is MihomoNode & { delayMs: number } =>
            node.alive !== false && node.delayMs !== null)
          .sort((left, right) => left.delayMs - right.delayMs);
        if (reachable.length === 0) {
          return response({ error: "没有测速成功的 Mihomo 节点" }, 502);
        }
        const best = reachable[0]!;
        if (parsed.data.autoSelect) await dependencies.selectNode(best.name);
        return response({
          ...await view(),
          speedTest: {
            testedAt: new Date().toISOString(),
            bestNode: best.name,
            selected: parsed.data.autoSelect,
            nodes,
          },
        });
      } catch (error) {
        return response({
          error: error instanceof Error ? error.message : "Mihomo 节点测速失败",
        }, 502);
      }
    },
  };
}
