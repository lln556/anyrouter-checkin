import { z } from "zod";

import { getAuthenticatedUser, type AuthUser } from "./auth";
import { formatLocalTime } from "./utils";
import {
  createNotificationSettingsRepository,
  type NotificationSettingView,
} from "./notification-settings";
import {
  WebhookTargetError,
  deliverWebhook,
  validateWebhookConfigurationTarget,
  type CheckinNotification,
  type WebhookDeliveryResult,
} from "./webhook";

type Awaitable<T> = T | Promise<T>;
type Authenticate = (request: Request) => Awaitable<AuthUser | null>;

interface NotificationSettingsRepository {
  getView(userId: number): Awaitable<NotificationSettingView>;
  upsert(userId: number, url: string | undefined, enabled: boolean): Awaitable<unknown>;
  remove(userId: number): Awaitable<unknown>;
}

interface TestNotificationSettingsRepository {
  getDecrypted(userId: number): Awaitable<{ url: string; enabled: boolean } | null>;
}

interface NotificationSettingsDependencies {
  authenticate: Authenticate;
  repository: NotificationSettingsRepository;
  validateTarget?: (url: string) => Awaitable<unknown>;
}

interface TestNotificationDependencies {
  authenticate: Authenticate;
  repository?: TestNotificationSettingsRepository;
  deliver: (url: string, notification: CheckinNotification) => Awaitable<WebhookDeliveryResult>;
}

const webhookUrl = z.string().trim().max(2048).url();
const updateSchema = z
  .object({
    url: webhookUrl.optional(),
    enabled: z.boolean(),
  })
  .strict();
const testSchema = z.object({ url: webhookUrl.optional() }).strict();

function response(data: unknown, status = 200) {
  return Response.json(data, { status });
}

function errorResponse(message: string, status: number) {
  return response({ error: message }, status);
}

async function parseJson(
  request: Request,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false, response: errorResponse("请求内容不是有效的 JSON", 400) };
  }
}

function safeTargetError() {
  return errorResponse("回调地址不可用", 400);
}

function knownConfigurationError(error: unknown) {
  if (!(error instanceof Error)) return null;
  if (error.message === "Cannot enable notification settings without a webhook URL") {
    return "启用通知前请先配置回调地址";
  }
  if (error.message === "Webhook URL is required to create notification settings") {
    return "请先配置回调地址";
  }
  return null;
}

export function createNotificationSettingsHandlers({
  authenticate,
  repository,
  validateTarget = validateWebhookConfigurationTarget,
}: NotificationSettingsDependencies) {
  return {
    async GET(request: Request) {
      const user = await authenticate(request);
      if (!user) return errorResponse("未登录", 401);
      return response({ setting: await repository.getView(user.userId) });
    },

    async PUT(request: Request) {
      const user = await authenticate(request);
      if (!user) return errorResponse("未登录", 401);

      const body = await parseJson(request);
      if (!body.ok) return body.response;
      const parsed = updateSchema.safeParse(body.value);
      if (!parsed.success) {
        return errorResponse(parsed.error.issues[0]?.message ?? "请求参数无效", 400);
      }

      try {
        if (parsed.data.url !== undefined) await validateTarget(parsed.data.url);
        await repository.upsert(user.userId, parsed.data.url, parsed.data.enabled);
        return response({ setting: await repository.getView(user.userId) });
      } catch (error) {
        if (error instanceof WebhookTargetError) return safeTargetError();
        const message = knownConfigurationError(error);
        return message
          ? errorResponse(message, 400)
          : errorResponse("通知设置更新失败", 500);
      }
    },

    async DELETE(request: Request) {
      const user = await authenticate(request);
      if (!user) return errorResponse("未登录", 401);
      await repository.remove(user.userId);
      return response({ success: true });
    },
  };
}

function createTestNotification(): CheckinNotification {
  return {
    schemaVersion: 1,
    event: "test",
    eventLabel: "回调测试",
    triggeredBy: "test",
    occurredAt: formatLocalTime(new Date()),
    timezone: "Asia/Shanghai",
    total: 1,
    succeeded: 1,
    failed: 0,
    results: [
      {
        accountId: null,
        username: "示例账号",
        success: true,
        status: "success",
        message: "通知测试成功",
        balance: null,
        usedQuota: null,
        income: null,
      },
    ],
  };
}

export function createTestNotificationHandler({
  authenticate,
  repository,
  deliver,
}: TestNotificationDependencies) {
  return {
    async POST(request: Request) {
      const user = await authenticate(request);
      if (!user) return errorResponse("未登录", 401);

      const body = await parseJson(request);
      if (!body.ok) return body.response;
      const parsed = testSchema.safeParse(body.value);
      if (!parsed.success) {
        return errorResponse(parsed.error.issues[0]?.message ?? "请求参数无效", 400);
      }

      try {
        let url = parsed.data.url;
        if (url === undefined) {
          if (!repository) return errorResponse("请先配置回调地址", 400);
          const stored = await repository.getDecrypted(user.userId);
          if (!stored) return errorResponse("请先配置回调地址", 400);
          if (!stored.enabled) return errorResponse("通知设置未启用", 400);
          url = stored.url;
        }

        const delivery = await deliver(url, createTestNotification());
        return delivery.success
          ? response({ delivery })
          : response({ delivery, error: delivery.error ?? "回调发送失败" }, 422);
      } catch (error) {
        if (error instanceof WebhookTargetError) return safeTargetError();
        return errorResponse("回调发送失败", 500);
      }
    },
  };
}

const repository = createNotificationSettingsRepository();

export const notificationSettingsHandlers = createNotificationSettingsHandlers({
  authenticate: (request) => getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]),
  repository,
  validateTarget: validateWebhookConfigurationTarget,
});

export const testNotificationHandler = createTestNotificationHandler({
  authenticate: (request) => getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]),
  repository,
  deliver: deliverWebhook,
});
