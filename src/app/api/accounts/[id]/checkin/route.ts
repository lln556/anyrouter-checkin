import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { apiError } from "@/lib/api";
import { getAuthenticatedUser } from "@/lib/auth";
import { checkinAccount, getOwnedAccount } from "@/lib/checkin-service";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const user = await getAuthenticatedUser(request);
  if (!user) return apiError("未登录", 401);
  const id = Number(params.id);
  if (!Number.isInteger(id) || id < 1) return apiError("账号 ID 无效");
  const account = await getOwnedAccount(id, user.userId);
  if (!account) return apiError("账号不存在", 404);
  const result = await checkinAccount(account);
  return NextResponse.json({ result }, { status: result.success ? 200 : 422 });
}
