import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { toAccountView } from "@/lib/account-view";
import { apiError, validationError } from "@/lib/api";
import { loginToAnyRouter } from "@/lib/anyrouter";
import { getAuthenticatedUser } from "@/lib/auth";
import { getOwnedAccount } from "@/lib/checkin-service";
import { db } from "@/lib/db";
import { accounts } from "@/lib/db/schema";
import { encrypt } from "@/lib/encryption";
import { createBrowserContext } from "@/lib/playwright-browser";

export const runtime = "nodejs";

const updateSchema = z
  .object({ isActive: z.boolean().optional(), password: z.string().min(1).max(256).optional() })
  .refine((value) => value.isActive !== undefined || value.password !== undefined, "没有可更新的字段");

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
    updatedAt: new Date().toISOString(),
  };
  if (parsed.data.isActive !== undefined) updates.isActive = parsed.data.isActive;

  if (parsed.data.password !== undefined) {
    const context = await createBrowserContext();
    try {
      const login = await loginToAnyRouter(context, account.anyrouterUsername, parsed.data.password);
      if (!login.success || !login.data) return apiError(`AnyRouter 登录失败：${login.message}`, 422);
      updates.anyrouterPassword = encrypt(parsed.data.password);
      updates.sessionCookie = encrypt(login.data.sessionCookie);
      updates.sessionRefreshedAt = new Date().toISOString();
    } finally {
      await context.close().catch(() => undefined);
    }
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
