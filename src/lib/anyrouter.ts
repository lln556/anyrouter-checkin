import type { BrowserContext, Page } from "playwright";

const BASE_URL = process.env.ANYROUTER_BASE_URL ?? "https://anyrouter.top";

type BrowserApiResponse = {
  status: number;
  ok: boolean;
  body: unknown;
  text: string;
};

export type AnyRouterFailureKind =
  | "auth"
  | "scope"
  | "turnstile"
  | "risk_control"
  | "disabled"
  | "other";

export type AnyRouterResult<T = undefined> = {
  success: boolean;
  status: number;
  message: string;
  failureKind?: AnyRouterFailureKind;
  data?: T;
};

export type AnyRouterProfile = {
  username: string;
  balance: number | null;
  usedQuota: number | null;
  apiUser: string | null;
};

export type AnyRouterAccountStats = {
  balance: number | null;
  usedQuota: number | null;
};

export type AnyRouterCredentials = {
  accessToken: string;
};

export type AnyRouterCheckinStatus = {
  enabled: boolean;
  checkedInToday: boolean;
  todayAwarded: number | null;
};

export type AnyRouterCheckinExecution = AnyRouterResult<{
  before: AnyRouterAccountStats | null;
  after: AnyRouterAccountStats | null;
  awarded: number | null;
  alreadyCheckedIn?: boolean;
}>;

const ACCESS_TOKEN_SCOPE_CODES = new Set([
  "ACCESS_TOKEN_SCOPE_DENIED",
  "ACCESS_TOKEN_ROUTE_UNDECLARED",
  "AUTH_SESSION_REQUIRED",
]);

const AUTH_FAILURE_CODES = new Set([
  "AUTH_UNAUTHORIZED",
  "AUTH_USER_DISABLED",
  "AUTH_USER_INVALID",
  "ACCESS_TOKEN_EXPIRED",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function looksLikeHtml(text: string) {
  const trimmed = text.trim();
  return /^<!DOCTYPE\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
}

function htmlToText(text: string) {
  return text
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readRawMessage(body: unknown): string {
  const record = asRecord(body);
  const message = record?.message ?? record?.msg ?? record?.error;
  return typeof message === "string" ? message.trim() : "";
}

function readErrorCode(body: unknown): string {
  const record = asRecord(body);
  return typeof record?.code === "string" ? record.code.trim().toUpperCase() : "";
}

function looksLikeWafBlock(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    looksLikeHtml(text) ||
    lower.includes("http_ratelimit") ||
    lower.includes("you have been blocked") ||
    lower.includes("403 forbidden")
  );
}

export function classifyAnyRouterFailure(
  status: number,
  body: unknown,
  fallbackText = "",
): AnyRouterFailureKind {
  if (isAccessTokenScopeFailure(status, body)) return "scope";
  if (isAuthenticationFailure(status, body)) return "auth";
  if (isTurnstileFailure(body)) return "turnstile";
  const rawMessage = readRawMessage(body);
  if (rawMessage.toLowerCase().includes("check-in feature is not enabled")) return "disabled";
  if (status === 403 || looksLikeWafBlock(fallbackText) || looksLikeWafBlock(rawMessage)) {
    return "risk_control";
  }
  return "other";
}

function formatScopeFailureMessage(rawMessage: string): string {
  if (rawMessage.startsWith("访问令牌缺少权限")) return rawMessage;
  const scopeMatch = /\b([a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*)\b/i.exec(rawMessage);
  if (scopeMatch?.[1]) {
    return `访问令牌缺少权限（${scopeMatch[1]}），请在 AnyRouter 控制台勾选 profile:read、wallet:read、wallet:write`;
  }
  return "访问令牌缺少权限，请在 AnyRouter 控制台勾选 profile:read、wallet:read、wallet:write";
}

function readMessage(body: unknown, fallback: string, status = 0): string {
  const rawMessage = readRawMessage(body);
  if (isAccessTokenScopeFailure(status, body)) {
    return formatScopeFailureMessage(rawMessage);
  }
  if (isTurnstileFailure(body)) {
    return "AnyRouter 开启了 Turnstile 人机验证，无法自动签到，请在网站手动完成";
  }
  if (rawMessage) return rawMessage;
  if (looksLikeHtml(fallback)) {
    const text = htmlToText(fallback).toLowerCase();
    if (text.includes("http_ratelimit")) {
      return "AnyRouter 防护/限流拦截（http_ratelimit），请稍后再试或更换代理 IP";
    }
    if (text.includes("you have been blocked") || text.includes("forbidden")) {
      return "AnyRouter 防护返回 403 Forbidden，可能是请求过于频繁、代理 IP 被限制或风控拦截";
    }
    return "AnyRouter 返回了非 JSON 响应（可能是凭证失效或被防火墙拦截）";
  }
  return fallback;
}

function stripWrappingQuotes(value: string) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function shanghaiDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Shanghai",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return {
    year: part("year"),
    month: part("month"),
    day: part("day"),
  };
}

function shanghaiMonth(date = new Date()): string {
  const { year, month } = shanghaiDateParts(date);
  return `${year}-${month}`;
}

function shanghaiDate(date = new Date()): string {
  const { year, month, day } = shanghaiDateParts(date);
  return `${year}-${month}-${day}`;
}

export function normalizeAccessToken(value: string): string | null {
  let raw = stripWrappingQuotes(value.trim().replace(/^\uFEFF/, "").trim());
  if (!raw) return null;

  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\uFEFF/, "").trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;

  raw = stripWrappingQuotes(firstLine);
  raw = raw.replace(/^Bearer\s+/i, "").trim();
  raw = stripWrappingQuotes(raw).replace(/^\uFEFF/, "").trim();
  if (!raw || /[\s\u0000-\u001f\u007f]/.test(raw)) return null;
  if (!/^nap_[A-Za-z0-9_-]{16,256}$/.test(raw)) return null;
  return raw;
}

export function normalizeApiUser(value: string) {
  const trimmed = value.trim().replace(/^\uFEFF/, "");
  if (!trimmed) return null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) return null;
  if (/^-\d+$/.test(trimmed) || trimmed === "0") return null;
  return trimmed;
}

export function isAccessTokenScopeFailure(status: number, body: unknown): boolean {
  if (typeof body === "string" && looksLikeWafBlock(body)) return false;
  const rawMessage = readRawMessage(body);
  if (rawMessage && looksLikeWafBlock(rawMessage)) return false;
  const code = readErrorCode(body);
  if (status === 403 && ACCESS_TOKEN_SCOPE_CODES.has(code)) return true;
  const lower = rawMessage.toLowerCase();
  return [
    "lacks the required permission",
    "access_token_scope_denied",
    "insufficient privileges",
    "缺少权限",
    "权限不足",
  ].some((part) => lower.includes(part));
}

export function isTurnstileFailure(body: unknown): boolean {
  const lower = readRawMessage(body).toLowerCase();
  return lower.includes("turnstile") || lower.includes("人机验证");
}

export function isAuthenticationFailure(status: number, body: unknown): boolean {
  if (isAccessTokenScopeFailure(status, body)) return false;
  if (status === 401) return true;
  const code = readErrorCode(body);
  if (AUTH_FAILURE_CODES.has(code)) return true;
  const message = readRawMessage(body).toLowerCase();
  return [
    "未登录",
    "请登录",
    "unauthorized",
    "not logged",
    "session expired",
    "invalid access token",
    "access token has expired",
    "authentication token",
    "invalid token",
    "无权进行此操作",
  ].some((part) => message.includes(part));
}

export function isAlreadyCheckedIn(body: unknown): boolean {
  const record = asRecord(body);
  const messageKey = typeof record?.message_key === "string" ? record.message_key : "";
  const text = `${readRawMessage(body)} ${messageKey}`.toLowerCase();
  return ["already checked in", "今日已签到", "已签到"].some((part) => text.includes(part));
}

export function isCheckinSuccessful(body: unknown): boolean {
  const record = asRecord(body);
  if (record?.success === true) return true;
  if (isAlreadyCheckedIn(body)) return true;
  const message = readRawMessage(body).toLowerCase();
  return ["签到成功", "check-in successful"].some((part) => message.includes(part));
}

function parseAwardAmount(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return numeric / 500_000;
}

export function parseCheckinStatusPayload(body: unknown): AnyRouterCheckinStatus | null {
  const record = asRecord(body);
  if (!record || record.success === false) return null;
  const data = asRecord(record.data);
  if (!data || typeof data.enabled !== "boolean") return null;

  if (!data.enabled) {
    return { enabled: false, checkedInToday: false, todayAwarded: null };
  }

  const stats = asRecord(data.stats);
  const checkedInToday = stats?.checked_in_today === true;
  let todayAwarded: number | null = null;
  if (checkedInToday && Array.isArray(stats?.records)) {
    const today = shanghaiDate();
    const records = stats.records
      .map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null);
    let selected = records.find((item) => item.checkin_date === today);
    if (!selected) {
      const dated = records.filter(
        (item) => typeof item.checkin_date === "string" && item.checkin_date.trim().length > 0,
      );
      if (dated.length > 0) {
        dated.sort((a, b) => String(b.checkin_date).localeCompare(String(a.checkin_date)));
        selected = dated[0];
      } else {
        selected = records[0];
      }
    }
    todayAwarded = parseAwardAmount(selected?.quota_awarded);
  }

  return { enabled: true, checkedInToday, todayAwarded };
}

export function parseCheckinAwardPayload(body: unknown): number | null {
  const record = asRecord(body);
  if (!record || record.success === false) return null;
  const data = asRecord(record.data);
  return parseAwardAmount(data?.quota_awarded);
}

export function parseBalancePayload(body: unknown) {
  return parseAccountStatsPayload(body).balance;
}

export function parseAccountStatsPayload(body: unknown): AnyRouterAccountStats {
  const record = asRecord(body);
  const data = asRecord(record?.data);
  const quota = data?.quota ?? record?.quota;
  const usedQuota = data?.used_quota ?? data?.usedQuota ?? record?.used_quota ?? record?.usedQuota;
  const numericQuota = typeof quota === "number" ? quota : Number(quota);
  const numericUsedQuota = typeof usedQuota === "number" ? usedQuota : Number(usedQuota);
  return {
    balance: Number.isFinite(numericQuota) ? numericQuota / 500_000 : null,
    usedQuota: Number.isFinite(numericUsedQuota) ? numericUsedQuota / 500_000 : null,
  };
}

export function parseProfilePayload(body: unknown): AnyRouterProfile | null {
  const record = asRecord(body);
  const data = asRecord(record?.data) ?? record;
  if (!data) return null;

  const usernameCandidates = [data.username, data.display_name, data.displayName, data.name, data.email];
  const username = usernameCandidates.find(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  if (!username) return null;

  const idCandidates = [data.id, data.user_id, data.userId];
  let apiUser: string | null = null;
  for (const candidate of idCandidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
      apiUser = String(Math.trunc(candidate));
      break;
    }
    if (typeof candidate === "string") {
      const normalized = normalizeApiUser(candidate);
      if (normalized) {
        apiUser = normalized;
        break;
      }
    }
  }

  return {
    username: username.trim(),
    ...parseAccountStatsPayload(body),
    apiUser,
  };
}

async function preparePage(page: Page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
}

async function browserFetch(
  page: Page,
  path: string,
  options: {
    method: "GET" | "POST";
    body?: Record<string, unknown>;
    accessToken: string;
  },
): Promise<BrowserApiResponse> {
  return page.evaluate(
    async ({ apiPath, method, requestBody, accessToken }) => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 30_000);
      try {
        const headers: Record<string, string> = {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
        };
        if (requestBody !== undefined) {
          headers["Content-Type"] = "application/json";
        }
        const response = await fetch(apiPath, {
          method,
          credentials: "include",
          signal: controller.signal,
          headers,
          body: requestBody !== undefined ? JSON.stringify(requestBody) : undefined,
        });
        const text = await response.text();
        let body: unknown = null;
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
        return { status: response.status, ok: response.ok, body, text: text.slice(0, 500) };
      } catch (error) {
        return {
          status: 0,
          ok: false,
          body: null,
          text: error instanceof Error ? error.message : "Browser request failed",
        };
      } finally {
        window.clearTimeout(timeout);
      }
    },
    {
      apiPath: path,
      method: options.method,
      requestBody: options.body,
      accessToken: options.accessToken,
    },
  );
}

function requireAccessToken(credentials: AnyRouterCredentials): string {
  const accessToken = normalizeAccessToken(credentials.accessToken);
  if (!accessToken) {
    throw new Error("访问令牌（PAT）格式无效，请粘贴以 nap_ 开头的访问令牌");
  }
  return accessToken;
}

async function withPage<T>(context: BrowserContext, task: (page: Page) => Promise<T>): Promise<T> {
  const page = await context.newPage();
  try {
    await preparePage(page);
    return await task(page);
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function fetchAccountStats(page: Page, accessToken: string) {
  const response = await browserFetch(page, "/api/user/self", {
    method: "GET",
    accessToken,
  });
  const record = asRecord(response.body);
  const stats = parseAccountStatsPayload(response.body);
  const valid =
    response.ok &&
    record?.success !== false &&
    !isAuthenticationFailure(response.status, response.body) &&
    !isAccessTokenScopeFailure(response.status, response.body) &&
    stats.balance !== null;
  return {
    response,
    stats: valid ? stats : null,
    failureKind: valid
      ? undefined
      : classifyAnyRouterFailure(response.status, response.body, response.text),
    message: readMessage(
      response.body,
      response.text || `Balance returned HTTP ${response.status}`,
      response.status,
    ),
  };
}

async function runCheckinRequests(page: Page, accessToken: string) {
  const statusResponse = await browserFetch(
    page,
    `/api/user/checkin?month=${shanghaiMonth()}`,
    { method: "GET", accessToken },
  );
  if (
    !statusResponse.ok ||
    isAuthenticationFailure(statusResponse.status, statusResponse.body) ||
    isAccessTokenScopeFailure(statusResponse.status, statusResponse.body)
  ) {
    return {
      success: false,
      status: statusResponse.status,
      failureKind: classifyAnyRouterFailure(
        statusResponse.status,
        statusResponse.body,
        statusResponse.text,
      ),
      message: readMessage(
        statusResponse.body,
        statusResponse.text || `Check-in status returned HTTP ${statusResponse.status}`,
        statusResponse.status,
      ),
      awarded: null as number | null,
      alreadyCheckedIn: false,
    };
  }

  const status = parseCheckinStatusPayload(statusResponse.body);
  if (!status) {
    return {
      success: false,
      status: statusResponse.status,
      failureKind: classifyAnyRouterFailure(
        statusResponse.status,
        statusResponse.body,
        statusResponse.text,
      ),
      message: readMessage(
        statusResponse.body,
        statusResponse.text || `Check-in status returned HTTP ${statusResponse.status}`,
        statusResponse.status,
      ),
      awarded: null as number | null,
      alreadyCheckedIn: false,
    };
  }
  if (!status.enabled) {
    return {
      success: false,
      status: statusResponse.status,
      failureKind: "disabled" as AnyRouterFailureKind,
      message: "AnyRouter 未开启签到功能",
      awarded: null as number | null,
      alreadyCheckedIn: false,
    };
  }
  if (status.checkedInToday) {
    return {
      success: true,
      status: statusResponse.status,
      failureKind: undefined,
      message: "今日已签到",
      awarded: 0 as number | null,
      alreadyCheckedIn: true,
    };
  }

  const checkin = await browserFetch(page, "/api/user/checkin", {
    method: "POST",
    accessToken,
  });
  if (isAlreadyCheckedIn(checkin.body)) {
    return {
      success: true,
      status: checkin.status,
      failureKind: undefined,
      message: "今日已签到",
      awarded: 0 as number | null,
      alreadyCheckedIn: true,
    };
  }
  if (!checkin.ok || !isCheckinSuccessful(checkin.body)) {
    return {
      success: false,
      status: checkin.status,
      failureKind: classifyAnyRouterFailure(checkin.status, checkin.body, checkin.text),
      message: readMessage(
        checkin.body,
        checkin.text || `Check-in returned HTTP ${checkin.status}`,
        checkin.status,
      ),
      awarded: null as number | null,
      alreadyCheckedIn: false,
    };
  }

  const awarded = parseCheckinAwardPayload(checkin.body);
  const message =
    awarded !== null
      ? `签到成功，获得 $${Number(awarded.toFixed(6))} 额度`
      : readMessage(checkin.body, checkin.text || "签到成功", checkin.status);
  return {
    success: true,
    status: checkin.status,
    failureKind: undefined,
    message,
    awarded,
    alreadyCheckedIn: false,
  };
}

export async function checkinAnyRouterWithStats(
  context: BrowserContext,
  credentials: AnyRouterCredentials,
): Promise<AnyRouterCheckinExecution> {
  const accessToken = requireAccessToken(credentials);
  return withPage(context, async (page) => {
    const before = await fetchAccountStats(page, accessToken);
    if (
      !before.response.ok ||
      before.stats === null ||
      isAuthenticationFailure(before.response.status, before.response.body) ||
      isAccessTokenScopeFailure(before.response.status, before.response.body)
    ) {
      return {
        success: false,
        status: before.response.status,
        failureKind: before.failureKind ?? "other",
        message: before.message,
        data: { before: null, after: null, awarded: null },
      };
    }

    const outcome = await runCheckinRequests(page, accessToken);
    if (outcome.alreadyCheckedIn) {
      return {
        success: true,
        status: outcome.status,
        message: outcome.message,
        data: {
          before: before.stats,
          after: before.stats,
          awarded: 0,
          alreadyCheckedIn: true,
        },
      };
    }
    if (!outcome.success) {
      return {
        success: false,
        status: outcome.status,
        failureKind: outcome.failureKind,
        message: outcome.message,
        data: { before: before.stats, after: null, awarded: null },
      };
    }

    const after = (await fetchAccountStats(page, accessToken)).stats;
    return {
      success: true,
      status: outcome.status,
      message: outcome.message,
      data: {
        before: before.stats,
        after,
        awarded: outcome.awarded,
      },
    };
  });
}

export async function checkinAnyRouter(
  context: BrowserContext,
  credentials: AnyRouterCredentials,
): Promise<AnyRouterResult> {
  const accessToken = requireAccessToken(credentials);
  return withPage(context, async (page) => {
    const outcome = await runCheckinRequests(page, accessToken);
    return {
      success: outcome.success,
      status: outcome.status,
      failureKind: outcome.failureKind,
      message: outcome.message,
    };
  });
}

export async function getAnyRouterBalance(
  context: BrowserContext,
  credentials: AnyRouterCredentials,
): Promise<AnyRouterResult<AnyRouterAccountStats>> {
  const accessToken = requireAccessToken(credentials);
  return withPage(context, async (page) => {
    const result = await fetchAccountStats(page, accessToken);
    if (!result.stats) {
      return {
        success: false,
        status: result.response.status,
        failureKind: result.failureKind ?? "other",
        message: result.message,
      };
    }
    return {
      success: true,
      status: result.response.status,
      message: result.message,
      data: result.stats,
    };
  });
}

export async function getAnyRouterProfile(
  context: BrowserContext,
  credentials: AnyRouterCredentials,
): Promise<AnyRouterResult<AnyRouterProfile>> {
  const accessToken = requireAccessToken(credentials);
  return withPage(context, async (page) => {
    const response = await browserFetch(page, "/api/user/self", {
      method: "GET",
      accessToken,
    });
    const profile = parseProfilePayload(response.body);
    const message = readMessage(
      response.body,
      response.text || `Profile returned HTTP ${response.status}`,
      response.status,
    );

    if (
      !response.ok ||
      isAuthenticationFailure(response.status, response.body) ||
      isAccessTokenScopeFailure(response.status, response.body)
    ) {
      return {
        success: false,
        status: response.status,
        failureKind: classifyAnyRouterFailure(response.status, response.body, response.text),
        message: message || "访问令牌（PAT）无效或已过期，请在 AnyRouter 控制台重新生成",
      };
    }
    if (!profile) {
      return {
        success: false,
        status: response.status,
        failureKind: classifyAnyRouterFailure(response.status, response.body, response.text),
        message: message || "无法从 AnyRouter 响应中解析用户信息",
      };
    }
    return {
      success: true,
      status: response.status,
      message,
      data: profile,
    };
  });
}
