import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type RequestOptions as HttpRequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";

import { fetch as undiciFetch, ProxyAgent } from "undici";

export type WebhookProvider = "wecom" | "serverchan" | "generic";

export interface CheckinNotification {
  schemaVersion: 1;
  event: "single" | "user_batch" | "scheduled" | "test";
  eventLabel: string;
  triggeredBy: "user" | "system" | "test";
  occurredAt: string;
  timezone: "Asia/Shanghai";
  total: number;
  succeeded: number;
  failed: number;
  results: Array<{
    accountId: number | null;
    username: string;
    ownerUsername?: string;
    success: boolean;
    status: "success" | "failed";
    message: string;
    balance: string | number | null;
    usedQuota: string | number | null;
    income: string | number | null;
  }>;
  omitted?: number;
}

export interface WebhookDeliveryResult {
  success: boolean;
  provider: WebhookProvider;
  status: number | null;
  error: string | null;
}

export class WebhookTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookTargetError";
  }
}

type Lookup = (hostname: string) => Promise<string[]>;
type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface WebhookTransportResponse {
  status: number;
  cancelBody: () => Promise<void>;
}

export type WebhookTransport = (
  url: URL,
  request: WebhookRequest,
  pinnedAddress: string,
  signal: AbortSignal,
) => Promise<WebhookTransportResponse>;

export interface WebhookDeliveryDependencies {
  lookup?: Lookup;
  fetcher?: Fetcher;
  transport?: WebhookTransport;
  proxyUrl?: string | null;
  timeoutMs?: number;
}

export interface WebhookRequest {
  url: string;
  provider: WebhookProvider;
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
  };
}

const WECOM_HOSTNAME = "qyapi.weixin.qq.com";
const SERVERCHAN_HOSTNAME = "sctapi.ftqq.com";
const MAX_RESULTS = 200;
const MAX_USERNAME_BYTES = 256;
const MAX_OWNER_BYTES = 256;
const MAX_MESSAGE_BYTES = 1024;
const MAX_OCCURRED_AT_BYTES = 128;
const WECOM_MARKDOWN_BYTES = 4096;
const SERVERCHAN_DESP_BYTES = 32 * 1024;
const GENERIC_JSON_BYTES = 128 * 1024;
const textEncoder = new TextEncoder();

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function detectWebhookProvider(url: string): WebhookProvider {
  const parsed = parseUrl(url);
  if (!parsed) return "generic";

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (
    hostname === WECOM_HOSTNAME &&
    parsed.pathname === "/cgi-bin/webhook/send" &&
    Boolean(parsed.searchParams.get("key"))
  ) {
    return "wecom";
  }
  if (
    hostname === SERVERCHAN_HOSTNAME &&
    /^\/(?:SCT|SCU)[A-Za-z0-9_-]+\.send$/.test(parsed.pathname)
  ) {
    return "serverchan";
  }
  return "generic";
}

export function maskWebhookUrl(url: string): string {
  const parsed = parseUrl(url);
  if (!parsed) return "[invalid webhook URL]";

  const provider = detectWebhookProvider(url);
  if (provider === "serverchan") {
    parsed.pathname = parsed.pathname.replace(/\/[^/]+?(\.send)?$/, "/***$1");
  } else if (provider === "generic") {
    const segments = parsed.pathname.split("/");
    segments.forEach((segment, index) => {
      if (segment) segments[index] = "***";
    });
    parsed.pathname = segments.join("/");
  }

  const queryKeys: string[] = [];
  parsed.searchParams.forEach((_value, key) => queryKeys.push(key));
  queryKeys.forEach((key) => parsed.searchParams.set(key, "***"));

  parsed.username = "";
  parsed.password = "";
  parsed.hash = "";

  return parsed.toString();
}

function notificationTitle(notification: CheckinNotification): string {
  return `${notification.eventLabel}：成功 ${notification.succeeded}，失败 ${notification.failed}`.slice(
    0,
    64,
  );
}

function utf8Length(value: string): number {
  return textEncoder.encode(value).byteLength;
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (utf8Length(value) <= maxBytes) return value;

  let result = "";
  let bytes = 0;
  for (const character of value) {
    const characterBytes = utf8Length(character);
    if (bytes + characterBytes > maxBytes) break;
    result += character;
    bytes += characterBytes;
  }
  return result;
}

function sanitizeNotification(notification: CheckinNotification): CheckinNotification {
  const sourceResults = Array.isArray(notification.results) ? notification.results : [];
  const results = sourceResults.slice(0, MAX_RESULTS).map((result) => ({
    accountId: Number.isInteger(result.accountId) ? result.accountId : null,
    username: truncateUtf8(String(result.username), MAX_USERNAME_BYTES),
    ...(result.ownerUsername === undefined
      ? {}
      : { ownerUsername: truncateUtf8(String(result.ownerUsername), MAX_OWNER_BYTES) }),
    success: result.success,
    status: result.success ? "success" as const : "failed" as const,
    message: truncateUtf8(String(result.message), MAX_MESSAGE_BYTES),
    balance: result.balance,
    usedQuota: result.usedQuota,
    income: result.income,
  }));
  const omitted = Math.max(0, notification.omitted ?? 0) + sourceResults.length - results.length;

  return {
    schemaVersion: 1,
    event: notification.event,
    eventLabel: truncateUtf8(String(notification.eventLabel), 128),
    triggeredBy: notification.triggeredBy,
    occurredAt: truncateUtf8(String(notification.occurredAt), MAX_OCCURRED_AT_BYTES),
    timezone: "Asia/Shanghai",
    total: notification.total,
    succeeded: notification.succeeded,
    failed: notification.failed,
    results,
    ...(omitted > 0 ? { omitted } : {}),
  };
}

function resultLine(result: CheckinNotification["results"][number]): string {
  const status = result.success ? "成功" : "失败";
  const owner = result.ownerUsername ? `（归属用户：${result.ownerUsername}）` : "";
  const value = (amount: string | number | null) => amount === null ? "--" : String(amount);
  return [
    `- **[${status}] ${result.username}**${owner}`,
    `  - 结果：${result.message}`,
    `  - 余额：${value(result.balance)}；累计消耗：${value(result.usedQuota)}；签到收入：${value(result.income)}`,
  ].join("\n");
}

function renderMarkdown(
  notification: CheckinNotification,
  selectedResults: CheckinNotification["results"],
  omitted: number,
): string {
  const lines = [
    `## ${notificationTitle(notification)}`,
    `触发方式：${notification.eventLabel}`,
    `执行时间：${notification.occurredAt}（${notification.timezone}）`,
    `执行汇总：共 ${notification.total}，成功 ${notification.succeeded}，失败 ${notification.failed}`,
    "",
  ];
  selectedResults.forEach((result) => lines.push(resultLine(result)));
  if (omitted > 0) lines.push(`- 已省略 ${omitted} 个账号`);
  return lines.join("\n");
}

function notificationMarkdown(notification: CheckinNotification, maxBytes: number): string {
  const selected: CheckinNotification["results"] = [];
  const preOmitted = notification.omitted ?? 0;

  for (const result of notification.results) {
    const candidate = [...selected, result];
    const omitted = preOmitted + notification.results.length - candidate.length;
    if (utf8Length(renderMarkdown(notification, candidate, omitted)) > maxBytes) break;
    selected.push(result);
  }

  const omitted = preOmitted + notification.results.length - selected.length;
  return renderMarkdown(notification, selected, omitted);
}

function boundedGenericBody(notification: CheckinNotification): string {
  const results = [...notification.results];
  let omitted = notification.omitted ?? 0;

  while (true) {
    const payload: CheckinNotification = {
      ...notification,
      results,
      ...(omitted > 0 ? { omitted } : {}),
    };
    if (omitted === 0) delete payload.omitted;
    const body = JSON.stringify(payload);
    if (utf8Length(body) <= GENERIC_JSON_BYTES || results.length === 0) return body;
    results.pop();
    omitted += 1;
  }
}

export function buildWebhookRequest(url: string, notification: CheckinNotification): WebhookRequest {
  const provider = detectWebhookProvider(url);
  const sanitized = sanitizeNotification(notification);
  if (provider === "wecom") {
    return {
      url,
      provider,
      init: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          msgtype: "markdown",
          markdown: { content: notificationMarkdown(sanitized, WECOM_MARKDOWN_BYTES) },
        }),
      },
    };
  }

  if (provider === "serverchan") {
    return {
      url,
      provider,
      init: {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: new URLSearchParams({
          title: notificationTitle(sanitized),
          desp: notificationMarkdown(sanitized, SERVERCHAN_DESP_BYTES),
        }).toString(),
      },
    };
  }

  return {
    url,
    provider,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: boundedGenericBody(sanitized),
    },
  };
}

function parseIpv4(address: string): number[] | null {
  if (isIP(address) !== 4) return null;
  return address.split(".").map(Number);
}

function isUnsafeIpv4(address: string): boolean {
  const bytes = parseIpv4(address);
  if (!bytes) return true;
  const [a, b, c] = bytes;

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 31 && c === 196) ||
    (a === 192 && b === 52 && c === 193) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 175 && c === 48) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function ipv6Groups(address: string): number[] | null {
  if (isIP(address) !== 6) return null;

  const [leftPart, rightPart = ""] = address.toLowerCase().split("::");
  if (address.split("::").length > 2) return null;
  const left = leftPart ? leftPart.split(":") : [];
  const right = rightPart ? rightPart.split(":") : [];
  const missing = 8 - left.length - right.length;
  if (!address.includes("::") && missing !== 0) return null;
  if (address.includes("::") && missing < 1) return null;

  const groups = [...left, ...Array<number>(missing).fill(0), ...right].map((group) =>
    typeof group === "number" ? group : Number.parseInt(group, 16),
  );
  return groups.length === 8 && groups.every((group) => Number.isFinite(group)) ? groups : null;
}

function isUnsafeIpv6(address: string): boolean {
  const groups = ipv6Groups(address);
  if (!groups) return true;

  const allZero = groups.every((group) => group === 0);
  const loopback = groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1;
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (mapped) {
    const ipv4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
    return isUnsafeIpv4(ipv4);
  }

  const first = groups[0];
  const uniqueLocal = (first & 0xfe00) === 0xfc00;
  const linkLocal = (first & 0xffc0) === 0xfe80;
  const multicast = (first & 0xff00) === 0xff00;
  const documentation = first === 0x2001 && groups[1] === 0x0db8;
  const extendedDocumentation = first === 0x3fff && (groups[1] & 0xf000) === 0;
  const specialAssignments = first === 0x2001 && groups[1] <= 0x01ff;
  const sixToFour = first === 0x2002;
  const globalUnicast = (first & 0xe000) === 0x2000;
  return (
    allZero ||
    loopback ||
    uniqueLocal ||
    linkLocal ||
    multicast ||
    specialAssignments ||
    documentation ||
    extendedDocumentation ||
    sixToFour ||
    !globalUnicast
  );
}

function isUnsafeIp(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isUnsafeIpv4(address);
  if (version === 6) return isUnsafeIpv6(address);
  return true;
}

const defaultLookup: Lookup = async (hostname) => {
  const answers = await dnsLookup(hostname, { all: true, verbatim: true });
  return answers.map((answer) => answer.address);
};

const SPECIAL_USE_HOSTNAME_SUFFIXES = [
  ".localhost",
  ".local",
  ".test",
  ".invalid",
  ".example",
  ".onion",
  ".home.arpa",
] as const;
const SPECIAL_USE_HOSTNAMES = new Set(["example.com", "example.net", "example.org"]);

function isSpecialUseHostname(hostname: string): boolean {
  return (
    SPECIAL_USE_HOSTNAMES.has(hostname) ||
    SPECIAL_USE_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  );
}

function validateWebhookUrlShape(url: string) {
  const parsed = parseUrl(url);
  if (!parsed) throw new WebhookTargetError("回调地址格式无效");
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new WebhookTargetError("回调地址仅支持 HTTP 或 HTTPS");
  }
  if (parsed.username || parsed.password) {
    throw new WebhookTargetError("回调地址不能包含凭据");
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname === "localhost") {
    throw new WebhookTargetError("回调目标地址不安全");
  }
  return { parsed, hostname };
}

export async function validateWebhookTarget(
  url: string,
  lookup: Lookup = defaultLookup,
): Promise<string[]> {
  const { hostname } = validateWebhookUrlShape(url);

  if (isIP(hostname)) {
    if (isUnsafeIp(hostname)) throw new WebhookTargetError("回调目标地址不安全");
    return [hostname];
  }
  if (isSpecialUseHostname(hostname)) {
    throw new WebhookTargetError("回调目标地址不安全");
  }

  let addresses: string[];
  try {
    addresses = await lookup(hostname);
  } catch {
    throw new WebhookTargetError("无法安全解析回调目标");
  }
  if (addresses.length === 0 || addresses.some(isUnsafeIp)) {
    throw new WebhookTargetError("回调目标地址不安全");
  }
  return addresses;
}

export async function validateWebhookConfigurationTarget(
  url: string,
  lookup: Lookup = defaultLookup,
) {
  const { hostname } = validateWebhookUrlShape(url);
  if (detectWebhookProvider(url) !== "generic") return [hostname];
  return validateWebhookTarget(url, lookup);
}

export interface PinnedRequestOptions extends HttpRequestOptions {
  headers: Record<string, string>;
  hostname: string;
  lookup: NonNullable<HttpRequestOptions["lookup"]>;
  path: string;
  servername?: string;
}

export function buildPinnedRequestOptions(
  url: URL,
  request: WebhookRequest,
  pinnedAddress: string,
): PinnedRequestOptions {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(pinnedAddress);
  const lookup: LookupFunction = (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [{ address: pinnedAddress, family }], undefined);
      return;
    }
    callback(null, pinnedAddress, family);
  };

  return {
    protocol: url.protocol,
    hostname,
    ...(url.port ? { port: Number(url.port) } : {}),
    method: request.init.method,
    path: `${url.pathname}${url.search}`,
    headers: {
      ...request.init.headers,
      host: url.host,
      "content-length": String(Buffer.byteLength(request.init.body, "utf8")),
    },
    lookup,
    ...(isIP(hostname) === 0 ? { servername: hostname } : {}),
  };
}

export const nodeWebhookTransport: WebhookTransport = (
  url,
  request,
  pinnedAddress,
  signal,
) =>
  new Promise((resolve, reject) => {
    const options = { ...buildPinnedRequestOptions(url, request, pinnedAddress), signal };
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const outgoing = send(options, (response) => {
      resolve({
        status: response.statusCode ?? 0,
        cancelBody: async () => {
          response.destroy();
        },
      });
    });
    outgoing.once("error", reject);
    outgoing.end(request.init.body);
  });

function fetcherTransport(fetcher: Fetcher): WebhookTransport {
  return async (url, request, _pinnedAddress, signal) => {
    const response = await fetcher(url, {
      ...request.init,
      redirect: "manual",
      signal,
    });
    return {
      status: response.status,
      cancelBody: async () => {
        await response.body?.cancel();
      },
    };
  };
}

const globalForWebhookProxy = globalThis as unknown as {
  webhookProxyAgents?: Map<string, ProxyAgent>;
};
const webhookProxyAgents = globalForWebhookProxy.webhookProxyAgents ?? new Map<string, ProxyAgent>();
globalForWebhookProxy.webhookProxyAgents = webhookProxyAgents;

function normalizedProxyUrl(value: string | null | undefined) {
  if (!value?.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function getConfiguredWebhookProxyUrl() {
  return normalizedProxyUrl(
    process.env.WEBHOOK_PROXY_URL ??
    process.env.MIHOMO_PROXY_URL ??
    process.env.PROXY_URL,
  );
}

export function proxyWebhookTransport(proxyUrl: string): WebhookTransport {
  let agent = webhookProxyAgents.get(proxyUrl);
  if (!agent) {
    agent = new ProxyAgent(proxyUrl);
    webhookProxyAgents.set(proxyUrl, agent);
  }
  return async (url, request, _pinnedAddress, signal) => {
    const response = await undiciFetch(url, {
      method: request.init.method,
      headers: request.init.headers,
      body: request.init.body,
      redirect: "manual",
      signal,
      dispatcher: agent,
    });
    return {
      status: response.status,
      cancelBody: async () => {
        await response.body?.cancel();
      },
    };
  };
}

export async function deliverWebhook(
  url: string,
  notification: CheckinNotification,
  dependencies: WebhookDeliveryDependencies = {},
): Promise<WebhookDeliveryResult> {
  const request = buildWebhookRequest(url, notification);
  const target = parseUrl(url);
  if (!target) throw new WebhookTargetError("回调地址格式无效");
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;

  const delivery = async () => {
    const proxyUrl = request.provider === "generic"
      ? null
      : normalizedProxyUrl(
          dependencies.proxyUrl === undefined
            ? getConfiguredWebhookProxyUrl()
            : dependencies.proxyUrl,
        );
    let pinnedAddress = "";
    let transport: WebhookTransport;
    if (proxyUrl) {
      validateWebhookUrlShape(url);
      transport = dependencies.transport ?? proxyWebhookTransport(proxyUrl);
    } else {
      const addresses = await validateWebhookTarget(url, dependencies.lookup ?? defaultLookup);
      pinnedAddress = addresses[0]!;
      transport = dependencies.transport ??
        (dependencies.fetcher ? fetcherTransport(dependencies.fetcher) : nodeWebhookTransport);
    }
    const response = await transport(target, request, pinnedAddress, controller.signal);
    const status = response.status;
    await response.cancelBody();
    return status;
  };

  const deadline = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new DOMException("webhook deadline exceeded", "AbortError"));
    }, dependencies.timeoutMs ?? 10_000);
  });

  try {
    const status = await Promise.race([delivery(), deadline]);
    if (status >= 200 && status < 300) {
      return { success: true, provider: request.provider, status, error: null };
    }
    return {
      success: false,
      provider: request.provider,
      status,
      error: `回调返回 HTTP ${status}`,
    };
  } catch (error) {
    if (error instanceof WebhookTargetError) throw error;
    const timedOut = controller.signal.aborted ||
      (error instanceof DOMException && error.name === "AbortError");
    return {
      success: false,
      provider: request.provider,
      status: null,
      error: timedOut ? "回调请求超时" : "回调网络请求失败",
    };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
