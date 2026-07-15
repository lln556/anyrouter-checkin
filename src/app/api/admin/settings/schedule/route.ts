import { getAuthenticatedUser } from "@/lib/auth";
import {
  createCheckinScheduleHandlers,
  createCheckinScheduleRepository,
} from "@/lib/checkin-schedule";
import { reloadCron } from "@/lib/cron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createCheckinScheduleHandlers({
  authenticate: (request) => getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]),
  repository: createCheckinScheduleRepository(),
  reloadSchedule: () => {
    reloadCron();
  },
});

export const GET = handlers.GET;
export const PUT = handlers.PUT;
