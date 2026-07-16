import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import {
  WebhookTargetError,
  buildPinnedRequestOptions,
  buildWebhookRequest,
  deliverWebhook,
  detectWebhookProvider,
  maskWebhookUrl,
  nodeWebhookTransport,
  validateWebhookConfigurationTarget,
  validateWebhookTarget,
  type CheckinNotification,
  type WebhookTransport,
} from "../src/lib/webhook";

const notification: CheckinNotification = {
  schemaVersion: 1,
  event: "user_batch",
  eventLabel: "用户批量签到",
  triggeredBy: "user",
  occurredAt: "2026-07-14T08:00:00.000Z",
  timezone: "Asia/Shanghai",
  total: 2,
  succeeded: 1,
  failed: 1,
  results: [
    {
      accountId: 1,
      username: "alice",
      success: true,
      status: "success",
      message: "签到成功",
      balance: "12.50",
      usedQuota: "3.50",
      income: "5.00",
    },
    {
      accountId: 2,
      username: "bob",
      ownerUsername: "admin",
      success: false,
      status: "failed",
      message: "会话失效",
      balance: null,
      usedQuota: null,
      income: null,
    },
  ],
};

const publicLookup = async () => ["8.8.8.8"];

test("detects official providers without trusting lookalike hostnames", () => {
  assert.equal(
    detectWebhookProvider("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret"),
    "wecom",
  );
  assert.equal(
    detectWebhookProvider("https://sctapi.ftqq.com/SCT123.send"),
    "serverchan",
  );
  assert.equal(detectWebhookProvider("https://hooks.example.com/callback"), "generic");
  assert.equal(detectWebhookProvider("https://qyapi.weixin.qq.com/unrelated"), "generic");
  assert.equal(detectWebhookProvider("https://sctapi.ftqq.com/unrelated"), "generic");
  assert.equal(
    detectWebhookProvider("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key="),
    "generic",
  );
  assert.equal(
    detectWebhookProvider("https://sctapi.ftqq.com/SCT_valid-key.send"),
    "serverchan",
  );
  for (const target of [
    "https://sctapi.ftqq.com/.send",
    "https://sctapi.ftqq.com/not-a-send-key.send",
    "https://sctapi.ftqq.com/SCT.send",
    "https://sctapi.ftqq.com/SCTkey%2Fcallback.send",
    "https://sctapi.ftqq.com/SCTkey.send/extra",
  ]) {
    assert.equal(detectWebhookProvider(target), "generic", target);
  }

  for (const hostname of [
    "qyapi.weixin.qq.com.evil.example",
    "evil-qyapi.weixin.qq.com",
    "sctapi.ftqq.com.evil.example",
    "evilsctapi.ftqq.com",
  ]) {
    assert.equal(detectWebhookProvider(`https://${hostname}/hook`), "generic");
  }
});

test("masks provider secrets and never returns malformed input", () => {
  const wecom = maskWebhookUrl(
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=wecom-secret&extra=topsecret",
  );
  assert.match(wecom, /key=\*\*\*/);
  assert.match(wecom, /extra=\*\*\*/);
  assert.doesNotMatch(wecom, /wecom-secret/);
  assert.doesNotMatch(wecom, /topsecret/);

  const serverchan = maskWebhookUrl(
    "https://sctapi.ftqq.com/SCT-secret.send?channel=query-secret#fragment-secret",
  );
  assert.match(serverchan, /\*\*\*\.send/);
  assert.match(serverchan, /channel=\*\*\*/);
  assert.doesNotMatch(serverchan, /SCT-secret|query-secret|fragment-secret/);
  assert.equal(serverchan.includes("#"), false);

  const generic = maskWebhookUrl(
    "https://hooks.example.com/team/path-token?api_key=query-secret&mode=fast",
  );
  assert.doesNotMatch(generic, /path-token|query-secret|mode=fast/);
  assert.match(generic, /\/\*\*\*\/\*\*\*/);
  assert.doesNotMatch(generic, /team/);

  const multiSegment = maskWebhookUrl("https://hooks.example.com/secret-token/callback");
  assert.equal(multiSegment, "https://hooks.example.com/***/***");
  assert.doesNotMatch(multiSegment, /secret-token|callback/);

  const credentialed = maskWebhookUrl(
    "https://private-user:private-password@hooks.example.com/path-token#fragment-secret",
  );
  assert.doesNotMatch(
    credentialed,
    /private-user|private-password|path-token|fragment-secret/,
  );
  assert.equal(credentialed.includes("#"), false);

  const malformed = "not-a-url-with-super-secret";
  const maskedMalformed = maskWebhookUrl(malformed);
  assert.equal(maskedMalformed.includes(malformed), false);
  assert.equal(maskedMalformed.includes("super-secret"), false);
});

test("builds WeCom, ServerChan, and generic request formats", () => {
  const wecom = buildWebhookRequest(
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret",
    notification,
  );
  assert.equal(wecom.init.method, "POST");
  assert.equal(wecom.init.headers?.["content-type"], "application/json");
  const wecomBody = JSON.parse(String(wecom.init.body));
  assert.equal(wecomBody.msgtype, "markdown");
  assert.match(wecomBody.markdown.content, /alice[\s\S]*签到成功[\s\S]*12\.50/);
  assert.match(wecomBody.markdown.content, /bob[\s\S]*admin[\s\S]*会话失效/);

  const serverchan = buildWebhookRequest(
    "https://sctapi.ftqq.com/SCT-secret.send",
    notification,
  );
  assert.equal(
    serverchan.init.headers?.["content-type"],
    "application/x-www-form-urlencoded;charset=UTF-8",
  );
  const form = new URLSearchParams(String(serverchan.init.body));
  assert.ok(form.get("title"));
  assert.ok((form.get("title")?.length ?? 65) <= 64);
  assert.match(form.get("desp") ?? "", /alice[\s\S]*签到成功[\s\S]*12\.50/);
  assert.match(form.get("desp") ?? "", /bob[\s\S]*admin[\s\S]*会话失效/);

  const generic = buildWebhookRequest("https://hooks.example.com/callback", notification);
  assert.equal(generic.init.headers?.["content-type"], "application/json");
  assert.deepEqual(JSON.parse(String(generic.init.body)), notification);
});

test("bounds provider payloads without splitting UTF-8 characters", () => {
  const oversized: CheckinNotification = {
    ...notification,
    total: 250,
    succeeded: 250,
    failed: 0,
    results: Array.from({ length: 250 }, (_, index) => ({
      accountId: index + 1,
      username: `账号${index}${"中".repeat(200)}`,
      ownerUsername: `管理员${"文".repeat(200)}`,
      success: true,
      status: "success" as const,
      message: `签到成功${"好".repeat(2_000)}`,
      balance: 12.5,
      usedQuota: 3.5,
      income: 5,
    })),
  };

  const wecom = buildWebhookRequest(
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret",
    oversized,
  );
  const wecomContent = JSON.parse(String(wecom.init.body)).markdown.content as string;
  assert.ok(Buffer.byteLength(wecomContent, "utf8") <= 4096);
  assert.match(wecomContent, /已省略 \d+ 个账号/);
  assert.equal(wecomContent.includes("\uFFFD"), false);

  const serverchan = buildWebhookRequest(
    "https://sctapi.ftqq.com/SCT-secret.send",
    oversized,
  );
  const desp = new URLSearchParams(String(serverchan.init.body)).get("desp") ?? "";
  assert.ok(Buffer.byteLength(desp, "utf8") <= 32 * 1024);
  assert.match(desp, /已省略 \d+ 个账号/);
  assert.equal(desp.includes("\uFFFD"), false);

  const generic = buildWebhookRequest("https://hooks.example.com/callback", oversized);
  assert.ok(Buffer.byteLength(String(generic.init.body), "utf8") <= 128 * 1024);
  const genericBody = JSON.parse(String(generic.init.body));
  assert.ok(genericBody.results.length <= 200);
  assert.ok(genericBody.omitted > 0);
  assert.equal(String(generic.init.body).includes("\uFFFD"), false);
});

test("keeps generated titles within 64 characters", () => {
  const longNotification: CheckinNotification = {
    ...notification,
    total: Number.MAX_SAFE_INTEGER,
    succeeded: Number.MAX_SAFE_INTEGER,
    failed: Number.MAX_SAFE_INTEGER,
  };
  const request = buildWebhookRequest(
    "https://sctapi.ftqq.com/SCT-secret.send",
    longNotification,
  );
  const title = new URLSearchParams(String(request.init.body)).get("title") ?? "";
  assert.ok(title.length <= 64, `title has ${title.length} characters`);
});

test("accepts only credential-free HTTP(S) targets", async () => {
  await validateWebhookTarget("https://hooks.example.com/callback", publicLookup);
  await validateWebhookTarget("http://hooks.example.com/callback", publicLookup);

  for (const target of [
    "ftp://hooks.example.com/callback",
    "https://user@hooks.example.com/callback",
    "https://user:password@hooks.example.com/callback",
  ]) {
    await assert.rejects(validateWebhookTarget(target, publicLookup), WebhookTargetError);
  }
});

test("official callback configuration tolerates proxy Fake-IP DNS without weakening generic validation", async () => {
  let lookups = 0;
  const fakeIpLookup = async () => {
    lookups += 1;
    return ["198.18.0.57"];
  };
  await validateWebhookConfigurationTarget(
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret",
    fakeIpLookup,
  );
  assert.equal(lookups, 0);

  await assert.rejects(
    validateWebhookConfigurationTarget(
      "https://qyapi.weixin.qq.com.evil.com/hook",
      fakeIpLookup,
    ),
    WebhookTargetError,
  );
  assert.equal(lookups, 1);
});

test("rejects local, private, reserved, and special-use IP literals", async () => {
  const targets = [
    "localhost",
    "localhost.",
    "127.0.0.1",
    "0.0.0.0",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "192.31.196.1",
    "192.52.193.1",
    "192.88.99.1",
    "192.175.48.1",
    "100.64.0.1",
    "169.254.1.1",
    "[::]",
    "[::1]",
    "[fc00::1]",
    "[fe80::1]",
    "[ff00::1]",
    "[::ffff:127.0.0.1]",
    "[::ffff:10.0.0.1]",
    "[2001::1]",
    "[2001:2::1]",
    "[2001:10::1]",
    "[2001:20::1]",
    "[2001:db8::1]",
    "[2002:a00:1::]",
    "[3fff::1]",
  ];

  for (const target of targets) {
    await assert.rejects(
      validateWebhookTarget(`http://${target}/callback`, publicLookup),
      WebhookTargetError,
      target,
    );
  }
});

test("rejects special-use hostnames before DNS lookup", async () => {
  for (const target of [
    "https://foo.localhost/callback",
    "https://printer.local/callback",
    "https://service.test/callback",
    "https://missing.invalid/callback",
    "https://reserved.example/callback",
    "https://hidden.onion/callback",
    "https://device.home.arpa/callback",
    "https://example.com/callback",
    "https://example.net/callback",
    "https://example.org/callback",
  ]) {
    let lookups = 0;
    await assert.rejects(
      validateWebhookTarget(target, async () => {
        lookups += 1;
        return ["8.8.8.8"];
      }),
      WebhookTargetError,
      target,
    );
    assert.equal(lookups, 0, target);
  }
});

test("rejects DNS targets when any answer is unsafe or lookup fails", async () => {
  await assert.rejects(
    validateWebhookTarget("https://hooks.example.com", async () => ["8.8.8.8", "10.0.0.1"]),
    WebhookTargetError,
  );
  await assert.rejects(
    validateWebhookTarget("https://hooks.example.com", async () => ["192.88.99.1"]),
    WebhookTargetError,
  );
  await assert.rejects(
    validateWebhookTarget("https://hooks.example.com", async () => []),
    WebhookTargetError,
  );
  await assert.rejects(
    validateWebhookTarget("https://hooks.example.com", async () => {
      throw new Error("DNS error containing secret.example.com");
    }),
    WebhookTargetError,
  );
});

test("pins delivery to the address returned by the validated lookup", async () => {
  let lookups = 0;
  const deliveredAddresses: string[] = [];
  const transport: WebhookTransport = async (_url, _request, pinnedAddress, signal) => {
    deliveredAddresses.push(pinnedAddress);
    assert.equal(signal.aborted, false);
    return { status: 204, cancelBody: async () => undefined };
  };

  const result = await deliverWebhook("https://hooks.example.com/callback", notification, {
    lookup: async () => {
      lookups += 1;
      return ["8.8.8.8"];
    },
    transport,
  });

  assert.equal(result.success, true);
  assert.equal(lookups, 1);
  assert.deepEqual(deliveredAddresses, ["8.8.8.8"]);
});

test("official callbacks use configured proxy transport without resolving Fake-IP locally", async () => {
  let lookups = 0;
  const pinnedAddresses: string[] = [];
  const result = await deliverWebhook(
    "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret",
    notification,
    {
      proxyUrl: "http://proxy.internal:7890",
      lookup: async () => {
        lookups += 1;
        return ["198.18.0.57"];
      },
      transport: async (_url, _request, pinnedAddress) => {
        pinnedAddresses.push(pinnedAddress);
        return { status: 204, cancelBody: async () => undefined };
      },
    },
  );

  assert.equal(result.success, true);
  assert.equal(lookups, 0);
  assert.deepEqual(pinnedAddresses, [""]);
});

test("builds pinned Node request options with original Host and TLS SNI", () => {
  const url = new URL("https://hooks.example.com:8443/callback?mode=test");
  const request = buildWebhookRequest(url.toString(), notification);
  const options = buildPinnedRequestOptions(url, request, "8.8.8.8");

  assert.equal(options.hostname, "hooks.example.com");
  assert.equal(options.servername, "hooks.example.com");
  assert.equal(options.headers?.host, "hooks.example.com:8443");
  assert.equal(options.path, "/callback?mode=test");

  let resolvedAddress: string | undefined;
  let resolvedFamily: number | undefined;
  const pinnedLookup = options.lookup as unknown as (
    hostname: string,
    options: object,
    callback: (error: Error | null, address: string, family: number) => void,
  ) => void;
  pinnedLookup("attacker-controlled.example", {}, (_error, address, family) => {
    resolvedAddress = address;
    resolvedFamily = family;
  });
  assert.equal(resolvedAddress, "8.8.8.8");
  assert.equal(resolvedFamily, 4);
});

test("node transport pins the real connection while preserving Host and request data", async () => {
  let resolveReceived!: (value: { host: string; method: string; body: string }) => void;
  const received = new Promise<{ host: string; method: string; body: string }>((resolve) => {
    resolveReceived = resolve;
  });
  const server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    incoming.on("end", () => {
      resolveReceived({
        host: incoming.headers.host ?? "",
        method: incoming.method ?? "",
        body: Buffer.concat(chunks).toString("utf8"),
      });
      response.statusCode = 202;
      response.end("response body must not be consumed");
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const url = new URL(`http://example.test:${port}/callback`);
    const request = buildWebhookRequest(url.toString(), notification);
    const response = await nodeWebhookTransport(
      url,
      request,
      "127.0.0.1",
      new AbortController().signal,
    );
    await response.cancelBody();

    assert.equal(response.status, 202);
    assert.deepEqual(await received, {
      host: `example.test:${port}`,
      method: "POST",
      body: request.init.body,
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("uses manual redirects and treats only 2xx as success", async () => {
  const seen: RequestInit[] = [];
  const statuses = [204, 302, 500];
  const fetcher: typeof fetch = async (_input, init) => {
    seen.push(init ?? {});
    const status = statuses.shift();
    return new Response(status === 204 ? null : "ignored response", { status });
  };

  const success = await deliverWebhook("https://hooks.example.com/callback", notification, {
    lookup: publicLookup,
    fetcher,
  });
  const redirect = await deliverWebhook("https://hooks.example.com/callback", notification, {
    lookup: publicLookup,
    fetcher,
  });
  const failure = await deliverWebhook("https://hooks.example.com/callback", notification, {
    lookup: publicLookup,
    fetcher,
  });

  assert.deepEqual(success, { success: true, provider: "generic", status: 204, error: null });
  assert.deepEqual(redirect, {
    success: false,
    provider: "generic",
    status: 302,
    error: "回调返回 HTTP 302",
  });
  assert.deepEqual(failure, {
    success: false,
    provider: "generic",
    status: 500,
    error: "回调返回 HTTP 500",
  });
  assert.equal(seen.length, 3);
  for (const init of seen) {
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "manual");
    assert.ok(init.signal);
  }
});

test("returns safe timeout and network summaries without exposing URLs", async () => {
  const target = "https://hooks.example.com/path/private-token?key=query-secret";
  const timeout = await deliverWebhook(target, notification, {
    lookup: publicLookup,
    timeoutMs: 5,
    fetcher: async (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      }),
  });
  assert.equal(timeout.success, false);
  assert.equal(timeout.status, null);
  assert.match(timeout.error ?? "", /超时/);

  const network = await deliverWebhook(target, notification, {
    lookup: publicLookup,
    fetcher: async () => {
      throw new Error(`connect failed: ${target}`);
    },
  });
  assert.equal(network.success, false);
  assert.equal(network.status, null);
  assert.match(network.error ?? "", /网络/);
  assert.doesNotMatch(network.error ?? "", /private-token|query-secret|hooks\.example/);
});

test("applies the total deadline to DNS lookup", async () => {
  const result = await deliverWebhook("https://hooks.example.com/callback", notification, {
    timeoutMs: 5,
    lookup: async () => new Promise<string[]>(() => undefined),
    transport: async () => {
      throw new Error("transport must not run before lookup completes");
    },
  });

  assert.deepEqual(result, {
    success: false,
    provider: "generic",
    status: null,
    error: "回调请求超时",
  });
});

test("applies the timeout to response body cancellation", async () => {
  const body = new ReadableStream<Uint8Array>(
    {
      cancel: async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        throw new DOMException("body aborted", "AbortError");
      },
    },
    { highWaterMark: 0 },
  );

  const result = await deliverWebhook("https://hooks.example.com/callback", notification, {
    lookup: publicLookup,
    timeoutMs: 5,
    fetcher: async () => new Response(body, { status: 200 }),
  });

  assert.deepEqual(result, {
    success: false,
    provider: "generic",
    status: null,
    error: "回调请求超时",
  });
});

test("cancels response bodies without consuming an oversized chunk", async () => {
  let reads = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        reads += 1;
        controller.enqueue(new Uint8Array(20 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );

  const result = await deliverWebhook("https://hooks.example.com/callback", notification, {
    lookup: publicLookup,
    fetcher: async () => new Response(body, { status: 200 }),
  });

  assert.equal(result.success, true);
  assert.equal(reads, 0);
  assert.equal(cancelled, true);
});
