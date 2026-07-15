import { eq } from "drizzle-orm";
import { truncates } from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";

import { apiError, validationError } from "@/lib/api";
import { hashPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { registrationResponseStatus } from "@/lib/user-approval";
import { now } from "@/lib/utils";

export const runtime = "nodejs";

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, "用户名至少需要 3 个字符")
    .max(32, "用户名最多 32 个字符")
    .regex(/^[a-zA-Z0-9_.-]+$/, "用户名只能包含字母、数字、点、下划线和连字符"),
  password: z.string().min(8, "密码至少需要 8 个字符").max(128, "密码最多 128 个字符"),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("请求内容不是有效的 JSON");
  }
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  if (truncates(parsed.data.password)) {
    return apiError("密码 UTF-8 长度不能超过 72 字节");
  }

  const username = parsed.data.username.toLowerCase();
  if (db.select({ id: users.id }).from(users).where(eq(users.username, username)).get()) {
    return apiError("用户名已被使用", 409);
  }

  const timestamp = now();
  const inserted = db
    .insert(users)
    .values({
      username,
      password: await hashPassword(parsed.data.password),
      approvalStatus: "pending",
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .returning({
      id: users.id,
      username: users.username,
      role: users.role,
      approvalStatus: users.approvalStatus,
    })
    .get();
  const user = {
    userId: inserted.id,
    username: inserted.username,
    role: inserted.role,
    approvalStatus: inserted.approvalStatus,
  };
  return NextResponse.json(
    { user, message: "注册申请已提交，等待管理员审批" },
    { status: registrationResponseStatus("pending") },
  );
}
