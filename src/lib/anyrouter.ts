import type { BrowserContext, Page } from "playwright";

const BASE_URL = process.env.ANYROUTER_BASE_URL ?? "https://anyrouter.top";

type BrowserApiResponse = {
  status: number;
  ok: boolean;
  body: unknown;
  text: string;
};

export type AnyRouterResult<T = undefined> = {
  success: boolean;
  status: number;
  message: string;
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
  session: string;
  apiUser: string;
};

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

function readMessage(body: unknown, fallback: string) {
  const record = asRecord(body);
  const message = record?.message ?? record?.msg ?? record?.error;
  if (typeof message === "string" && message.trim()) return message;
  // 如果 fallback 是 HTML 页面（比如 CDN/WAF 返回的 403 页面），
  // 就不要把原始 HTML 暴露给用户
  if (looksLikeHtml(fallback)) {
    const text = htmlToText(fallback).toLowerCase();
    if (text.includes("http_ratelimit")) {
      return "AnyRouter 防护/限流拦截（http_ratelimit），请稍后再试或更换代理 IP";
    }
    if (text.includes("you have been blocked") || text.includes("forbidden")) {
      return "AnyRouter 防护返回 403 Forbidden，可能是请求过于频繁、代理 IP 被限制或风控拦截";
    }
    return "AnyRouter 返回了非 JSON 响应（可能是 session 过期或被防火墙拦截）";
  }
  return fallback;
}

export type ParsedSessionCookie = {
  name: string;
  value: string;
  serialized: string;
};

function stripWrappingQuotes(value: string) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function hasDisallowedCookieChars(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    // Chromium 拒绝控制字符；空格/分号/逗号也会导致 cookie 字段非法
    if (code <= 0x1f || code === 0x7f || code === 0x20 || code === 0x3b || code === 0x2c) {
      return true;
    }
  }
  return false;
}

/**
 * 判断是否像 "其它 cookie 名=值"。
 * AnyRouter session 常见为较长 base64，末尾可带 = / == 填充，绝不能误拒。
 */
function looksLikeOtherCookiePair(value: string) {
  // 真实 session 通常很长；短的 name=value 才像误粘贴的其它 cookie
  if (value.length >= 40) return false;

  const match = /^([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(.+)$/.exec(value);
  if (!match) return false;
  if (match[1].toLowerCase() === "session") return false;
  return true;
}

/**
 * 兼容用户从浏览器复制的多种 session 形态：
 * - 纯 cookie 值
 * - session=...
 * - Bearer ...
 * - 带 Path/HttpOnly 等属性的整段 cookie
 * - 前后引号/空白/换行
 */
export function parseSessionCookie(value: string): ParsedSessionCookie | null {
  let raw = stripWrappingQuotes(value.trim().replace(/^\uFEFF/, ""));
  if (!raw) return null;

  raw = raw.replace(/^Bearer\s+/i, "").trim();
  raw = stripWrappingQuotes(raw);
  raw = raw.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!raw) return null;

  let cookieValue = raw;
  if (/^session\s*=/i.test(raw)) {
    cookieValue = raw.replace(/^session\s*=/i, "").split(";", 1)[0]?.trim() ?? "";
  } else {
    const embedded = /(?:^|;\s*)session\s*=\s*([^;]+)/i.exec(raw);
    if (embedded?.[1]) {
      cookieValue = embedded[1].trim();
    } else if (raw.includes(";")) {
      return null;
    } else if (looksLikeOtherCookiePair(raw)) {
      return null;
    }
  }

  cookieValue = stripWrappingQuotes(cookieValue).trim();
  if (!cookieValue || hasDisallowedCookieChars(cookieValue)) return null;

  return {
    name: "session",
    value: cookieValue,
    serialized: `session=${cookieValue}`,
  };
}

export function normalizeSession(value: string) {
  return parseSessionCookie(value)?.serialized ?? null;
}

export function normalizeApiUser(value: string) {
  const trimmed = value.trim().replace(/^\uFEFF/, "");
  if (!trimmed) return null;
  // 常见为纯数字用户 ID；也兼容少量字母数字 ID
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) return null;
  // 负数/单数字通常表示未登录，社区脚本也这样判断
  if (/^-\d+$/.test(trimmed) || trimmed === "0") return null;
  return trimmed;
}

export function extractSessionFromLogin(body: unknown) {
  const record = asRecord(body);
  const data = asRecord(record?.data);
  const candidates = [
    record?.token,
    record?.session,
    record?.accessToken,
    data?.token,
    data?.session,
    data?.accessToken,
    typeof record?.data === "string" ? record.data : null,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string") {
      const session = normalizeSession(candidate);
      if (session) return session;
    }
  }
  return null;
}

export function isAuthenticationFailure(status: number, body: unknown) {
  if (status === 401) return true;
  const message = readMessage(body, "").toLowerCase();
  return [
    "未登录",
    "请登录",
    "unauthorized",
    "not logged",
    "session expired",
    "new-api-user",
    "无权进行此操作",
  ].some((part) => message.includes(part));
}

export function isCheckinSuccessful(body: unknown) {
  const record = asRecord(body);
  if (record?.success === true) return true;
  const message = readMessage(body, "").toLowerCase();
  return ["已签到", "签到成功", "already", "success"].some((part) => message.includes(part));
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
    body?: Record<string, string>;
    apiUser: string;
  },
): Promise<BrowserApiResponse> {
  return page.evaluate(
    async ({ apiPath, method, requestBody, apiUser }) => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 30_000);
      try {
        const response = await fetch(apiPath, {
          method,
          credentials: "include",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            "New-Api-User": apiUser,
          },
          body: requestBody ? JSON.stringify(requestBody) : undefined,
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
      apiUser: options.apiUser,
    },
  );
}

function requireCredentials(credentials: AnyRouterCredentials) {
  const parsed = parseSessionCookie(credentials.session);
  if (!parsed) {
    throw new Error("Session 格式无效，请只粘贴 session 的 cookie 值（不要带其它 cookie）");
  }
  const apiUser = normalizeApiUser(credentials.apiUser);
  if (!apiUser) {
    throw new Error("New-Api-User 无效，请填写浏览器请求头中的数字用户 ID");
  }
  return { session: parsed, apiUser };
}

/**
 * 注入 session + New-Api-User：
 * 1) 优先 CDP Network.setCookie
 * 2) 再尝试 Playwright addCookies
 * 3) page.route 兜底补齐 Cookie 与 New-Api-User
 */
async function installCredentials(
  context: BrowserContext,
  page: Page,
  credentials: AnyRouterCredentials,
) {
  const { session, apiUser } = requireCredentials(credentials);
  const target = new URL(BASE_URL);
  const cookieHeader = session.serialized;
  const errors: string[] = [];
  let installed = false;

  try {
    const client = await context.newCDPSession(page);
    await client.send("Network.enable");
    const byUrl = await client.send("Network.setCookie", {
      name: session.name,
      value: session.value,
      url: `${target.origin}/`,
      path: "/",
      secure: target.protocol === "https:",
      httpOnly: true,
      sameSite: "Lax",
    });
    if (byUrl?.success === false) {
      const byDomain = await client.send("Network.setCookie", {
        name: session.name,
        value: session.value,
        domain: target.hostname,
        path: "/",
        secure: target.protocol === "https:",
        httpOnly: true,
        sameSite: "Lax",
      });
      if (byDomain?.success === false) {
        errors.push("CDP Network.setCookie 返回 success=false");
      } else {
        installed = true;
      }
    } else {
      installed = true;
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "CDP 写入失败");
  }

  if (!installed) {
    try {
      await context.addCookies([
        {
          name: session.name,
          value: session.value,
          url: `${target.origin}/`,
        },
      ]);
      installed = true;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "addCookies 失败");
    }
  }

  await page.route("**/api/**", async (route) => {
    const headers = { ...route.request().headers() };
    const existing = headers.cookie ?? "";
    if (!/(?:^|;\s*)session=/.test(existing)) {
      headers.cookie = existing ? `${existing}; ${cookieHeader}` : cookieHeader;
    }
    headers["new-api-user"] = apiUser;
    await route.continue({ headers });
  });

  if (!installed) {
    console.warn("[anyrouter] cookie jar 写入失败，已回退到请求拦截注入:", errors.join(" | "));
  }

  return { session, apiUser };
}

async function withCredentialsPage<T>(
  context: BrowserContext,
  credentials: AnyRouterCredentials,
  task: (page: Page, apiUser: string) => Promise<T>,
): Promise<T> {
  const page = await context.newPage();
  try {
    const installed = await installCredentials(context, page, credentials);
    await preparePage(page);
    return await task(page, installed.apiUser);
  } finally {
    await page.unroute("**/api/**").catch(() => undefined);
    await page.close().catch(() => undefined);
  }
}

export type AnyRouterCheckinExecution = AnyRouterResult<{
  before: AnyRouterAccountStats | null;
  after: AnyRouterAccountStats | null;
}>;

async function fetchAccountStats(page: Page, apiUser: string) {
  const response = await browserFetch(page, "/api/user/self", { method: "GET", apiUser });
  const stats = parseAccountStatsPayload(response.body);
  return {
    response,
    stats: response.ok && stats.balance !== null ? stats : null,
    message: readMessage(response.body, response.text || `Balance returned HTTP ${response.status}`),
  };
}

export async function checkinAnyRouterWithStats(
  context: BrowserContext,
  credentials: AnyRouterCredentials,
): Promise<AnyRouterCheckinExecution> {
  return withCredentialsPage(context, credentials, async (page, apiUser) => {
    const before = await fetchAccountStats(page, apiUser);
    if (isAuthenticationFailure(before.response.status, before.response.body)) {
      return {
        success: false,
        status: before.response.status,
        message: before.message,
        data: { before: null, after: null },
      };
    }

    const checkin = await browserFetch(page, "/api/user/sign_in", {
      method: "POST",
      body: {},
      apiUser,
    });
    const success = checkin.ok && isCheckinSuccessful(checkin.body);
    const message = readMessage(
      checkin.body,
      checkin.text || `Check-in returned HTTP ${checkin.status}`,
    );
    let after: AnyRouterAccountStats | null = null;
    if (success) {
      after = (await fetchAccountStats(page, apiUser)).stats;
    }
    return {
      success,
      status: checkin.status,
      message,
      data: { before: before.stats, after },
    };
  });
}

export async function checkinAnyRouter(
  context: BrowserContext,
  credentials: AnyRouterCredentials,
): Promise<AnyRouterResult> {
  return withCredentialsPage(context, credentials, async (page, apiUser) => {
    const response = await browserFetch(page, "/api/user/sign_in", {
      method: "POST",
      body: {},
      apiUser,
    });
    return {
      success: response.ok && isCheckinSuccessful(response.body),
      status: response.status,
      message: readMessage(response.body, response.text || `Check-in returned HTTP ${response.status}`),
    };
  });
}

export async function getAnyRouterBalance(
  context: BrowserContext,
  credentials: AnyRouterCredentials,
): Promise<AnyRouterResult<AnyRouterAccountStats>> {
  return withCredentialsPage(context, credentials, async (page, apiUser) => {
    const result = await fetchAccountStats(page, apiUser);
    if (!result.stats) {
      return { success: false, status: result.response.status, message: result.message };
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
  return withCredentialsPage(context, credentials, async (page, apiUser) => {
    const response = await browserFetch(page, "/api/user/self", { method: "GET", apiUser });
    const profile = parseProfilePayload(response.body);
    const message = readMessage(response.body, response.text || `Profile returned HTTP ${response.status}`);

    if (!response.ok || isAuthenticationFailure(response.status, response.body)) {
      return {
        success: false,
        status: response.status,
        message: message || "Session / New-Api-User 无效或已过期，请重新从浏览器复制",
      };
    }
    if (!profile) {
      return {
        success: false,
        status: response.status,
        message: message || "无法从 AnyRouter 响应中解析用户信息",
      };
    }
    return {
      success: true,
      status: response.status,
      message,
      data: {
        ...profile,
        apiUser: profile.apiUser ?? apiUser,
      },
    };
  });
}
