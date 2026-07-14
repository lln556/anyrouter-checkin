import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { apiError } from "@/lib/api";
import { runScheduledCheckin } from "@/lib/cron";

export const runtime = "nodejs";
export const maxDuration = 600;

export async function POST(request: NextRequest) {
  const expected = process.env.CRON_API_KEY;
  const supplied = request.headers.get("x-cron-key") ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!expected || !supplied || supplied !== expected) return apiError("Cron 密钥无效", 401);

  const execution = await runScheduledCheckin();
  const results = execution.results;
  return NextResponse.json({
    skipped: execution.skipped,
    results,
    summary: {
      total: results.length,
      succeeded: results.filter((result) => result.success).length,
      failed: results.filter((result) => !result.success).length,
    },
  });
}
