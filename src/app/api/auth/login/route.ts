import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { apiError } from "@/lib/api";
import {
  authCookieOptions,
  AUTH_COOKIE_NAME,
  signToken,
  verifyPassword,
} from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { isLoginAllowedForApprovalStatus, type ApprovalStatus } from "@/lib/user-approval";

export const runtime = "nodejs";

const loginSchema = z.object({ username: z.string().trim().min(1), password: z.string().min(1) });

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("请求内容不是有效的 JSON");
  }
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) return apiError("请输入用户名和密码");

  const storedUser = db
    .select()
    .from(users)
    .where(eq(users.username, parsed.data.username.toLowerCase()))
    .get();
  if (!storedUser || !(await verifyPassword(parsed.data.password, storedUser.password))) {
    return apiError("用户名或密码错误", 401);
  }
  const approval = isLoginAllowedForApprovalStatus(storedUser.approvalStatus as ApprovalStatus);
  if (!approval.allowed) return apiError(approval.message ?? "账号不可登录", 403);

  const user = { userId: storedUser.id, username: storedUser.username, role: storedUser.role };
  const token = await signToken(user, storedUser.updatedAt);
  const response = NextResponse.json({ user });
  response.cookies.set(AUTH_COOKIE_NAME, token, authCookieOptions);
  return response;
}
