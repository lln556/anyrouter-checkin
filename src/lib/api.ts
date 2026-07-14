import { NextResponse } from "next/server";
import type { ZodError } from "zod";

export function apiError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export function validationError(error: ZodError) {
  return apiError(error.issues[0]?.message ?? "请求参数无效", 400);
}
