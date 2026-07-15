import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { apiError } from "@/lib/api";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  createCheckinScheduleRepository,
  getPublicCheckinSchedule,
} from "@/lib/checkin-schedule";
import { getDashboardSnapshot } from "@/lib/dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) return apiError("未登录", 401);

  return NextResponse.json({
    ...getDashboardSnapshot(user.userId),
    schedule: getPublicCheckinSchedule(createCheckinScheduleRepository()),
  });
}
