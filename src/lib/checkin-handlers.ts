import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { apiError } from "./api";
import type { AuthUser } from "./auth";
import type { CheckinServiceResult } from "./checkin-service";
import type { Account } from "./db/schema";
import type { WebhookDeliveryResult } from "./webhook";

type Awaitable<T> = T | Promise<T>;
type CheckinResponse = {
  notification: WebhookDeliveryResult | null;
};

export interface CheckinHandlerDependencies {
  authenticate: (request: NextRequest) => Awaitable<AuthUser | null>;
  getOwned: (accountId: number, userId: number) => Awaitable<Account | undefined>;
  runSingle: (account: Account) => Awaitable<CheckinResponse & { result: CheckinServiceResult }>;
  runBatch: (
    userId: number,
  ) => Awaitable<CheckinResponse & { results: CheckinServiceResult[] }>;
}

export function createCheckinHandlers(dependencies: CheckinHandlerDependencies) {
  return {
    async batchPOST(request: NextRequest) {
      const user = await dependencies.authenticate(request);
      if (!user) return apiError("未登录", 401);
      const { results, notification } = await dependencies.runBatch(user.userId);
      return NextResponse.json({
        results,
        notification,
        summary: {
          total: results.length,
          succeeded: results.filter((result) => result.success).length,
          failed: results.filter((result) => !result.success).length,
        },
      });
    },
    async singlePOST(
      request: NextRequest,
      { params }: { params: { id: string } },
    ) {
      const user = await dependencies.authenticate(request);
      if (!user) return apiError("未登录", 401);
      const id = Number(params.id);
      if (!Number.isInteger(id) || id < 1) return apiError("账号 ID 无效");
      const account = await dependencies.getOwned(id, user.userId);
      if (!account) return apiError("账号不存在", 404);
      const { result, notification } = await dependencies.runSingle(account);
      return NextResponse.json({ result, notification }, { status: result.success ? 200 : 422 });
    },
  };
}

export const checkinHandlers = createCheckinHandlers({
  authenticate: async (request) => (await import("./auth")).getAuthenticatedUser(request),
  getOwned: async (accountId, userId) =>
    (await import("./checkin-service")).getOwnedAccount(accountId, userId),
  runSingle: async (account) =>
    (await import("./checkin-notifications")).checkinNotifications.single(account),
  runBatch: async (userId) =>
    (await import("./checkin-notifications")).checkinNotifications.userBatch(userId),
});
