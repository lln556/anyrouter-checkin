import { and, desc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { toAccountView } from "@/lib/account-view";
import { apiError, validationError } from "@/lib/api";
import { getAnyRouterBalance, loginToAnyRouter } from "@/lib/anyrouter";
import { getAuthenticatedUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { accounts } from "@/lib/db/schema";
import { encrypt } from "@/lib/encryption";
import { createBrowserContext } from "@/lib/playwright-browser";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const accountSchema = z.object({
  username: z.string().trim().min(1, "请输入 AnyRouter 用户名").max(128),
  password: z.string().min(1, "请输入 AnyRouter 密码").max(256),
});

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) return apiError("未登录", 401);
  const rows = db
    .select()
    .from(accounts)
    .where(eq(accounts.userId, user.userId))
    .orderBy(desc(accounts.createdAt))
    .all();
  return NextResponse.json({ accounts: rows.map(toAccountView) });
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) return apiError("未登录", 401);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("请求内容不是有效的 JSON");
  }
  const parsed = accountSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  const duplicate = db
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.userId, user.userId),
        eq(accounts.anyrouterUsername, parsed.data.username),
      ),
    )
    .get();
  if (duplicate) return apiError("该 AnyRouter 账号已添加", 409);

  const context = await createBrowserContext();
  try {
    const login = await loginToAnyRouter(context, parsed.data.username, parsed.data.password);
    if (!login.success || !login.data) return apiError(`AnyRouter 登录失败：${login.message}`, 422);

    const balanceResult = await getAnyRouterBalance(context, login.data.sessionCookie);
    const inserted = db
      .insert(accounts)
      .values({
        userId: user.userId,
        anyrouterUsername: parsed.data.username,
        anyrouterPassword: encrypt(parsed.data.password),
        sessionCookie: encrypt(login.data.sessionCookie),
        sessionRefreshedAt: new Date().toISOString(),
        balance: balanceResult.success && balanceResult.data ? balanceResult.data.balance : null,
      })
      .returning()
      .get();
    return NextResponse.json({ account: toAccountView(inserted) }, { status: 201 });
  } catch (error) {
    return apiError(error instanceof Error ? error.message : "添加账号失败", 502);
  } finally {
    await context.close().catch(() => undefined);
  }
}
