import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { apiError } from "@/lib/api";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  createCheckinScheduleRepository,
  getPublicCheckinSchedule,
} from "@/lib/checkin-schedule";
import { listUnsucceededActiveAccountsToday } from "@/lib/checkin-service";
import { getDailyRetryState } from "@/lib/cron";
import { getDashboardSnapshot } from "@/lib/dashboard";
import { shanghaiDayKey } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) return apiError("未登录", 401);

  const now = new Date();
  const snapshot = getDashboardSnapshot(user.userId, undefined, () => now);
  const retryState = getDailyRetryState();
  const nextRetryAt =
    retryState.status === "scheduled" &&
    retryState.day === shanghaiDayKey(now) &&
    listUnsucceededActiveAccountsToday(undefined, now).some(
      (account) => account.userId === user.userId,
    )
      ? retryState.nextRetryAt
      : null;

  return NextResponse.json({
    ...snapshot,
    nextRetryAt,
    schedule: getPublicCheckinSchedule(createCheckinScheduleRepository()),
  });
}
