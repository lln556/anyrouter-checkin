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

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function readMessage(body: unknown, fallback: string) {
  const record = asRecord(body);
  const message = record?.message ?? record?.msg ?? record?.error;
  return typeof message === "string" && message.trim() ? message : fallback;
}

function normalizeSession(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("Bearer ")) return `session=${trimmed.slice(7).trim()}`;
  if (trimmed.startsWith("session=")) return trimmed.split(";", 1)[0];
  if (trimmed.includes("=")) return null;
  return `session=${trimmed}`;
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
  if (status === 401 || status === 403) return true;
  const message = readMessage(body, "").toLowerCase();
  return ["未登录", "请登录", "unauthorized", "not logged", "session expired"].some((part) =>
    message.includes(part),
  );
}

export function isCheckinSuccessful(body: unknown) {
  const record = asRecord(body);
  if (record?.success === true) return true;
  const message = readMessage(body, "").toLowerCase();
  return ["已签到", "签到成功", "already", "success"].some((part) => message.includes(part));
}

export function parseBalancePayload(body: unknown) {
  const record = asRecord(body);
  const data = asRecord(record?.data);
  const quota = data?.quota ?? record?.quota;
  const numericQuota = typeof quota === "number" ? quota : Number(quota);
  return Number.isFinite(numericQuota) ? numericQuota / 500_000 : null;
}

async function preparePage(context: BrowserContext) {
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/`, { waitUntil: "load", timeout: 30_000 });
  await page.waitForTimeout(3_000);
  return page;
}

async function browserFetch(
  page: Page,
  path: string,
  options: { method: "GET" | "POST"; body?: Record<string, string> },
): Promise<BrowserApiResponse> {
  return page.evaluate(
    async ({ apiPath, method, requestBody }) => {
      try {
        const response = await fetch(apiPath, {
          method,
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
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
      }
    },
    { apiPath: path, method: options.method, requestBody: options.body },
  );
}

async function setSessionCookie(context: BrowserContext, sessionCookie: string) {
  const normalized = normalizeSession(sessionCookie);
  if (!normalized) throw new Error("Stored session cookie is invalid");
  const separator = normalized.indexOf("=");
  await context.addCookies([
    {
      name: normalized.slice(0, separator),
      value: normalized.slice(separator + 1),
      url: BASE_URL,
      httpOnly: true,
      secure: BASE_URL.startsWith("https:"),
      sameSite: "Lax",
    },
  ]);
}

export async function loginToAnyRouter(
  context: BrowserContext,
  username: string,
  password: string,
): Promise<AnyRouterResult<{ sessionCookie: string }>> {
  const page = await preparePage(context);
  try {
    const response = await browserFetch(page, "/api/user/login", {
      method: "POST",
      body: { username, password },
    });
    const cookies = await context.cookies(BASE_URL);
    const sessionCookie =
      cookies.find((cookie) => cookie.name.toLowerCase() === "session")
        ? `session=${cookies.find((cookie) => cookie.name.toLowerCase() === "session")!.value}`
        : extractSessionFromLogin(response.body);
    const message = readMessage(response.body, response.text || `Login returned HTTP ${response.status}`);

    if (!response.ok || !sessionCookie) {
      return { success: false, status: response.status, message };
    }
    return { success: true, status: response.status, message, data: { sessionCookie } };
  } finally {
    await page.close().catch(() => undefined);
  }
}

export async function checkinAnyRouter(
  context: BrowserContext,
  sessionCookie: string,
): Promise<AnyRouterResult> {
  const page = await preparePage(context);
  try {
    await setSessionCookie(context, sessionCookie);
    const response = await browserFetch(page, "/api/user/sign_in", { method: "POST", body: {} });
    return {
      success: response.ok && isCheckinSuccessful(response.body),
      status: response.status,
      message: readMessage(response.body, response.text || `Check-in returned HTTP ${response.status}`),
    };
  } finally {
    await page.close().catch(() => undefined);
  }
}

export async function getAnyRouterBalance(
  context: BrowserContext,
  sessionCookie: string,
): Promise<AnyRouterResult<{ balance: number }>> {
  const page = await preparePage(context);
  try {
    await setSessionCookie(context, sessionCookie);
    const response = await browserFetch(page, "/api/user/self", { method: "GET" });
    const balance = parseBalancePayload(response.body);
    const message = readMessage(response.body, response.text || `Balance returned HTTP ${response.status}`);
    if (!response.ok || balance === null) {
      return { success: false, status: response.status, message };
    }
    return { success: true, status: response.status, message, data: { balance } };
  } finally {
    await page.close().catch(() => undefined);
  }
}
