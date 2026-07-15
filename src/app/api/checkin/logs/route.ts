import { and, desc, eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { apiError, validationError } from "@/lib/api";
import { getAuthenticatedUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { accounts, checkinLogs } from "@/lib/db/schema";
import { normalizeUtcTimestamp } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  accountId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) return apiError("未登录", 401);
  const raw = Object.fromEntries(request.nextUrl.searchParams.entries());
  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) return validationError(parsed.error);

  const condition = and(
    eq(checkinLogs.userId, user.userId),
    parsed.data.accountId ? eq(checkinLogs.accountId, parsed.data.accountId) : undefined,
  );
  const logRows = db
    .select({
      id: checkinLogs.id,
      accountId: checkinLogs.accountId,
      username: accounts.anyrouterUsername,
      success: checkinLogs.success,
      message: checkinLogs.message,
      balance: checkinLogs.balance,
      usedQuota: checkinLogs.usedQuota,
      income: checkinLogs.income,
      createdAt: checkinLogs.createdAt,
    })
    .from(checkinLogs)
    .innerJoin(accounts, eq(checkinLogs.accountId, accounts.id))
    .where(condition)
    .orderBy(desc(checkinLogs.createdAt), desc(checkinLogs.id))
    .limit(parsed.data.limit)
    .offset(parsed.data.offset)
    .all();
  const logs = logRows.map((log) => ({
    ...log,
    createdAt: normalizeUtcTimestamp(log.createdAt),
  }));
  const total =
    db
    .select({ count: sql<number>`count(*)` })
    .from(checkinLogs)
    .where(condition)
      .get()?.count ?? 0;

  return NextResponse.json({
    logs,
    pagination: { total, limit: parsed.data.limit, offset: parsed.data.offset },
  });
}
