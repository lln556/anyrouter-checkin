import type { AnyRouterFailureKind } from "./anyrouter";

export type ProxyAttemptMetadata = {
  nodeName: string | null;
  nodeType: string | null;
};

export type RetryAttemptOutcome<T> = {
  value: T;
  success: boolean;
  statusCode: number | null;
  message: string;
  failureKind?: AnyRouterFailureKind;
  outboundIp: string | null;
};

export type RecordedAttempt<T> = ProxyAttemptMetadata & RetryAttemptOutcome<T> & {
  attemptNumber: number;
  durationMs: number;
};

const NON_RETRYABLE_FAILURE_KINDS = new Set<AnyRouterFailureKind>([
  "auth",
  "scope",
  "turnstile",
  "disabled",
]);

export function isRiskControlFailure(
  statusCode: number | null,
  message: string,
  failureKind?: AnyRouterFailureKind,
) {
  if (failureKind) {
    return failureKind === "risk_control";
  }
  if (statusCode === 403) return true;
  const normalized = message.toLowerCase();
  return [
    "http_ratelimit",
    "403 forbidden",
    "风控",
    "代理 ip 被限制",
    "you have been blocked",
  ].some((part) => normalized.includes(part));
}

export function isTransientTransportFailure(message: string) {
  const normalized = message.toLowerCase();
  return [
    "net::err_connection_closed",
    "net::err_connection_reset",
    "net::err_connection_refused",
    "net::err_proxy_connection_failed",
    "net::err_tunnel_connection_failed",
    "net::err_timed_out",
    "econnreset",
    "econnrefused",
    "etimedout",
    "socket hang up",
  ].some((part) => normalized.includes(part));
}

export function isTransientGatewayFailure(statusCode: number | null) {
  return statusCode === 502 || statusCode === 503 || statusCode === 504;
}

export function isRetryableCheckinFailure(
  statusCode: number | null,
  message: string,
  failureKind?: AnyRouterFailureKind,
) {
  if (failureKind && NON_RETRYABLE_FAILURE_KINDS.has(failureKind)) {
    return false;
  }
  return isRiskControlFailure(statusCode, message, failureKind) ||
    isTransientGatewayFailure(statusCode) ||
    isTransientTransportFailure(message);
}

export async function runCheckinWithRetry<T>({
  maxRetries,
  getMetadata,
  attempt,
  switchNode,
  recordAttempt,
  wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
}: {
  maxRetries: number;
  getMetadata: () => Promise<ProxyAttemptMetadata>;
  attempt: (attemptNumber: number) => Promise<RetryAttemptOutcome<T>>;
  switchNode: () => Promise<unknown>;
  recordAttempt: (attempt: RecordedAttempt<T>) => Promise<void> | void;
  wait?: (milliseconds: number) => Promise<void>;
}) {
  const attempts: RecordedAttempt<T>[] = [];
  for (let attemptNumber = 1; attemptNumber <= maxRetries + 1; attemptNumber += 1) {
    const metadata = await getMetadata().catch(() => ({ nodeName: null, nodeType: null }));
    const startedAt = Date.now();
    const outcome = await attempt(attemptNumber);
    const recorded: RecordedAttempt<T> = {
      ...metadata,
      ...outcome,
      attemptNumber,
      durationMs: Date.now() - startedAt,
    };
    attempts.push(recorded);
    await recordAttempt(recorded);
    if (
      outcome.success ||
      attemptNumber > maxRetries ||
      !isRetryableCheckinFailure(outcome.statusCode, outcome.message, outcome.failureKind)
    ) {
      return { outcome, attempts };
    }
    try {
      await switchNode();
    } catch (error) {
      return {
        outcome: {
          ...outcome,
          message: `${outcome.message}；换节点失败：${error instanceof Error ? error.message : "未知错误"}`,
        },
        attempts,
      };
    }
    await wait(1_200);
  }
  throw new Error("签到重试状态异常");
}

let managedQueue: Promise<void> = Promise.resolve();

export async function withManagedCheckinLock<T>(enabled: boolean, task: () => Promise<T>) {
  if (!enabled) return task();
  const previous = managedQueue;
  let release: () => void = () => undefined;
  managedQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous.catch(() => undefined);
  try {
    return await task();
  } finally {
    release();
  }
}
