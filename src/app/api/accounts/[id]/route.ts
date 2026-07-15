import { and, eq, ne } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { toAccountView } from "@/lib/account-view";
import { apiError, validationError } from "@/lib/api";
import { getAnyRouterProfile, normalizeApiUser, normalizeSession } from "@/lib/anyrouter";
import { getAuthenticatedUser } from "@/lib/auth";
import { getOwnedAccount } from "@/lib/checkin-service";
import { db } from "@/lib/db";
import { accounts } from "@/lib/db/schema";
import { decrypt, encrypt } from "@/lib/encryption";
import { createBrowserContext } from "@/lib/playwright-browser";
import { now } from "@/lib/utils";

export const runtime = "nodejs";

const updateSchema = z
  .object({
    isActive: z.boolean().optional(),
    name: z.string().trim().min(1).max(128).optional(),
    session: z.string().trim().min(8).max(4096).optional(),
    apiUser: z.string().trim().min(1).max(64).optional(),
  })
  .refine(
    (value) =>
      value.isActive !== undefined ||
      value.name !== undefined ||
      value.session !== undefined ||
      value.apiUser !== undefined,
    "没有可更新的字段",
  );

function parseId(value: string) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  const user = await getAuthenticatedUser(request);
  if (!user) return apiError("未登录", 401);
  const id = parseId(params.id);
  if (!id) return apiError("账号 ID 无效");
  const account = await getOwnedAccount(id, user.userId);
  if (!account) return apiError("账号不存在", 404);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("请求内容不是有效的 JSON");
  }
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  const updates: Partial<typeof accounts.$inferInsert> = {
    updatedAt: now(),
  };
  if (parsed.data.isActive !== undefined) updates.isActive = parsed.data.isActive;
  if (parsed.data.name !== undefined) updates.anyrouterUsername = parsed.data.name;

  const shouldValidateCredentials =
    parsed.data.session !== undefined || parsed.data.apiUser !== undefined;

  if (shouldValidateCredentials) {
    let sessionValue: string;
    if (parsed.data.session !== undefined) {
      const normalizedSession = normalizeSession(parsed.data.session);
      if (!normalizedSession) {
        return apiError("Session 格式无效，请粘贴 session cookie 值或 session=... 字符串");
      }
      sessionValue = normalizedSession;
    } else {
      sessionValue = decrypt(account.sessionCookie);
    }

    const apiUserInput = parsed.data.apiUser ?? account.apiUser;
    const normalizedApiUser = normalizeApiUser(apiUserInput);
    if (!normalizedApiUser) {
      return apiError("New-Api-User 无效，请填写浏览器请求头中的数字用户 ID");
    }

    const context = await createBrowserContext();
    try {
      const profile = await getAnyRouterProfile(context, {
        session: sessionValue,
        apiUser: normalizedApiUser,
      });
      if (!profile.success || !profile.data) {
        return apiError(`凭证验证失败：${profile.message}`, 422);
      }
      if (parsed.data.session !== undefined) {
        updates.sessionCookie = encrypt(sessionValue);
        updates.sessionRefreshedAt = now();
      }
      updates.apiUser = profile.data.apiUser ?? normalizedApiUser;
      if (profile.data.balance !== null) updates.balance = profile.data.balance;
      if (profile.data.usedQuota !== null) updates.usedQuota = profile.data.usedQuota;
      if (!parsed.data.name) {
        updates.anyrouterUsername = profile.data.username;
      }
    } finally {
      await context.close().catch(() => undefined);
    }
  }

  if (updates.anyrouterUsername) {
    const duplicate = db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(
        eq(accounts.userId, user.userId),
        eq(accounts.anyrouterUsername, updates.anyrouterUsername),
        ne(accounts.id, id),
      ))
      .get();
    if (duplicate) return apiError("该账号备注名已存在，请换一个名称", 409);
  }

  const updated = db.update(accounts).set(updates).where(eq(accounts.id, id)).returning().get();
  return NextResponse.json({ account: toAccountView(updated) });
}

export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  const user = await getAuthenticatedUser(request);
  if (!user) return apiError("未登录", 401);
  const id = parseId(params.id);
  if (!id) return apiError("账号 ID 无效");
  const account = await getOwnedAccount(id, user.userId);
  if (!account) return apiError("账号不存在", 404);
  db.delete(accounts).where(eq(accounts.id, id)).run();
  return NextResponse.json({ success: true });
}
