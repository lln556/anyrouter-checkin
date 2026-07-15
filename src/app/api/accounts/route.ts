import { and, desc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { toAccountView } from "@/lib/account-view";
import { apiError, validationError } from "@/lib/api";
import { getAnyRouterProfile, normalizeApiUser, normalizeSession } from "@/lib/anyrouter";
import { getAuthenticatedUser } from "@/lib/auth";
import { getAccountCheckinSummaries } from "@/lib/checkin-summary";
import { db } from "@/lib/db";
import { accounts } from "@/lib/db/schema";
import { encrypt } from "@/lib/encryption";
import { createBrowserContext } from "@/lib/playwright-browser";
import { now } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const accountSchema = z.object({
  // 可选备注名；不填则从 AnyRouter 资料接口解析
  name: z.string().trim().max(128).optional(),
  session: z.string().trim().min(8, "请粘贴 Session cookie").max(4096),
  apiUser: z.string().trim().min(1, "请填写 New-Api-User").max(64),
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
  const summaries = getAccountCheckinSummaries(rows);
  return NextResponse.json({
    accounts: rows.map((account) => toAccountView(account, summaries.get(account.id))),
  });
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

  const normalizedSession = normalizeSession(parsed.data.session);
  if (!normalizedSession) {
    return apiError("Session 格式无效，请粘贴 session cookie 值或 session=... 字符串");
  }
  const normalizedApiUser = normalizeApiUser(parsed.data.apiUser);
  if (!normalizedApiUser) {
    return apiError("New-Api-User 无效，请填写浏览器请求头中的数字用户 ID");
  }

  const context = await createBrowserContext();
  try {
    const profile = await getAnyRouterProfile(context, {
      session: normalizedSession,
      apiUser: normalizedApiUser,
    });
    if (!profile.success || !profile.data) {
      return apiError(`Session 验证失败：${profile.message}`, 422);
    }

    const displayName = parsed.data.name?.trim() || profile.data.username;
    const duplicate = db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, user.userId), eq(accounts.anyrouterUsername, displayName)))
      .get();
    if (duplicate) return apiError("该账号备注名已存在，请换一个名称", 409);

    const timestamp = now();
    const inserted = db
      .insert(accounts)
      .values({
        userId: user.userId,
        anyrouterUsername: displayName,
        sessionCookie: encrypt(normalizedSession),
        apiUser: profile.data.apiUser ?? normalizedApiUser,
        sessionRefreshedAt: timestamp,
        balance: profile.data.balance,
        usedQuota: profile.data.usedQuota,
        extraData: JSON.stringify({
          initialBalance: profile.data.balance,
          initialUsedQuota: profile.data.usedQuota,
        }),
        createdAt: timestamp,
        updatedAt: timestamp,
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
