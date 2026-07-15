import { getAuthenticatedUser } from "@/lib/auth";
import {
  createCheckinScheduleRepository,
  getPublicCheckinSchedule,
} from "@/lib/checkin-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]);
  if (!user) return Response.json({ error: "未登录" }, { status: 401 });

  return Response.json({ setting: getPublicCheckinSchedule(createCheckinScheduleRepository()) });
}
