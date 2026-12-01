import { and, desc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { toAccountView } from "@/lib/account-view";
import { apiError, validationError } from "@/lib/api";
import { getAnyRouterProfile, normalizeAccessToken, normalizeApiUser } from "@/lib/anyrouter";
import { getAuthenticatedUser } from "@/lib/auth";
import { getAccountCheckinSummaries } from "@/lib/checkin-summary";
import { db } from "@/lib/db";
import { accounts } from "@/lib/db/schema";
import { encrypt } from "@/lib/encryption";
import { createBrowserContext } from "@/lib/playwright-browser";
import { now } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const accountSchema = z
  .object({
    name: z.string().trim().max(128).optional(),
    accessToken: z.string().trim().min(1).max(4096).optional(),
    session: z.string().trim().min(1).max(4096).optional(),
    apiUser: z.string().trim().max(64).optional(),
  })
  .refine(
    (value) => Boolean(value.accessToken || value.session),
    "请粘贴以 nap_ 开头的访问令牌",
  );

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

  const rawToken = parsed.data.accessToken ?? parsed.data.session ?? "";
  const accessToken = normalizeAccessToken(rawToken);
  if (!accessToken) {
    return apiError("访问令牌格式无效，请粘贴以 nap_ 开头的 AnyRouter 访问令牌");
  }
  const fallbackApiUser = normalizeApiUser(parsed.data.apiUser ?? "");

  const context = await createBrowserContext();
  try {
    const profile = await getAnyRouterProfile(context, { accessToken });
    if (!profile.success || !profile.data) {
      return apiError(`访问令牌验证失败：${profile.message}`, 422);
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
        sessionCookie: encrypt(accessToken),
        apiUser: profile.data.apiUser ?? fallbackApiUser ?? "0",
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
