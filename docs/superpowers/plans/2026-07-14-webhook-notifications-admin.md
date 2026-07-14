# Webhook Notifications and Admin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add one encrypted Webhook configuration per user, test and dispatch check-in notifications, bootstrap an environment-configured administrator, and give that administrator a read-only platform account view.

**Architecture:** Keep provider formatting and network safety in a focused `webhook` module, persistence in `notification-settings`, and recipient grouping in `notification-service`. Existing check-in functions continue to own check-in and log persistence; API routes and the cron runner call the notification orchestrator after results are persisted, so notification failure never changes check-in status.

**Tech Stack:** Next.js 14 App Router, TypeScript, SQLite, Drizzle ORM, Zod, Node.js `fetch`/DNS APIs, React 18, Tailwind CSS, Node test runner through `tsx`.

---

## File Structure

Create these focused files:

- `src/lib/admin-bootstrap.ts`: validate administrator environment variables and idempotently create/update the administrator.
- `src/lib/webhook.ts`: identify providers, mask and validate URLs, build provider requests, enforce network policy, and send one request.
- `src/lib/notification-settings.ts`: read/write encrypted user notification settings and return safe views.
- `src/lib/notification-handlers.ts`: framework-light authenticated handlers used by the notification routes.
- `src/lib/notification-service.ts`: create test/check-in messages, select owner/admin recipients, deduplicate, dispatch, and summarize delivery.
- `src/lib/checkin-notifications.ts`: sequence persisted manual check-ins before notification delivery.
- `src/app/api/notification-settings/route.ts`: current-user GET/PUT/DELETE endpoint.
- `src/app/api/notification-settings/test/route.ts`: current-user test delivery endpoint using an unsaved URL.
- `src/components/settings/notification-settings-form.tsx`: notification configuration UI.
- `src/app/settings/page.tsx`: settings page entry.
- `src/lib/admin-accounts.ts`: paginated, sanitized platform account query.
- `src/app/api/admin/accounts/route.ts`: administrator-only platform account endpoint.
- `src/components/admin/platform-account-list.tsx`: read-only administrator list.
- `src/app/admin/accounts/page.tsx`: administrator page entry.
- `tests/admin-bootstrap.test.ts`: environment normalization behavior.
- `tests/notification-settings.test.ts`: encrypted persistence and safe public views.
- `tests/webhook.test.ts`: provider payloads, masking, URL policy, and delivery errors.
- `tests/notification-api.test.ts`: authenticated current-user settings and unsaved test delivery.
- `tests/notification-service.test.ts`: recipient grouping, deduplication, and failure isolation.
- `tests/checkin-notifications.test.ts`: manual check-in and notification sequencing.
- `tests/admin-accounts.test.ts`: role guard and sanitized account projection.

Modify these existing files:

- `src/lib/db/schema.ts`, `src/lib/db/index.ts`, `drizzle/0000_nosy_vector.sql`, `drizzle/meta/0000_snapshot.json`: notification settings schema and migration.
- `src/instrumentation-node.ts`: run administrator bootstrap before cron registration.
- `src/app/api/checkin/route.ts`, `src/app/api/accounts/[id]/checkin/route.ts`, `src/lib/cron.ts`: trigger notifications after persisted check-in results.
- `src/lib/client-types.ts`: safe notification and administrator list view types.
- `src/components/layout/sidebar.tsx`, `src/components/layout/mobile-nav.tsx`, `src/components/layout/header.tsx`: role-aware navigation and administrator label.
- `.env.example`, `docker-compose.yml`, `README.md`, `docs/deploy.md`: deployment configuration and feature documentation.

The worktree already contains user-owned edits in several modified files. Before each edit, re-read the current file and preserve overlapping changes.

### Task 1: Notification Settings Schema and Safe Persistence

**Files:**
- Modify: `src/lib/db/schema.ts`
- Modify: `src/lib/db/index.ts`
- Modify: `drizzle/0000_nosy_vector.sql`
- Modify: `drizzle/meta/0000_snapshot.json`
- Create: `src/lib/notification-settings.ts`
- Create: `tests/notification-settings.test.ts`

- [ ] **Step 1: Write the failing encryption/view test**

Create a test around an injectable repository boundary so the test uses a temporary in-memory SQLite database and the real `encrypt`/`decrypt` functions:

```ts
test("notification settings store encrypted URLs", () => {
  const repository = createNotificationSettingsRepository(testDb);
  repository.upsert(7, "https://sctapi.ftqq.com/SCTsecret.send", true);

  const raw = testDb.select().from(notificationSettings).get();
  assert.ok(raw);
  assert.equal(raw.webhookUrl.includes("SCTsecret"), false);
  assert.deepEqual(repository.getDecrypted(7), {
    url: "https://sctapi.ftqq.com/SCTsecret.send",
    enabled: true,
  });
});
```

- [ ] **Step 2: Run the test and verify RED**

Run: `npx tsx --test tests/notification-settings.test.ts`

Expected: FAIL because `notificationSettings` and `createNotificationSettingsRepository` do not exist.

- [ ] **Step 3: Add the schema, idempotent migration, and repository**

Add the Drizzle table with a unique user index and cascade delete:

```ts
export const notificationSettings = sqliteTable(
  "notification_settings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    webhookUrl: text("webhook_url").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (table) => ({ userUnique: uniqueIndex("idx_notification_settings_user").on(table.userId) }),
);
```

Add equivalent `CREATE TABLE IF NOT EXISTS` and `CREATE UNIQUE INDEX IF NOT EXISTS` SQL to runtime initialization and tracked Drizzle artifacts. Implement this repository contract:

```ts
export function createNotificationSettingsRepository(database = db) {
  return {
    get(userId: number): NotificationSetting | undefined,
    getDecrypted(userId: number): { url: string; enabled: boolean } | null,
    upsert(userId: number, url: string | undefined, enabled: boolean): NotificationSetting,
    remove(userId: number): void,
  };
}
```

`upsert` encrypts a provided URL, retains the old encrypted URL when `url` is `undefined`, and rejects enabling a missing configuration. No public API serializes the decrypted value.

- [ ] **Step 4: Run schema and persistence tests**

Run: `npx tsx --test tests/notification-settings.test.ts`

Expected: PASS; the raw stored value does not contain the callback secret.

- [ ] **Step 5: Commit the schema slice**

```bash
git add src/lib/db/schema.ts src/lib/db/index.ts drizzle/0000_nosy_vector.sql drizzle/meta/0000_snapshot.json src/lib/notification-settings.ts tests/notification-settings.test.ts
git commit -m "feat(notifications): 加密保存用户回调配置" -m "Constraint: 每个用户仅保留一个回调地址" -m "Tested: npx tsx --test tests/notification-settings.test.ts" -m "Confidence: high" -m "Scope-risk: moderate"
```

### Task 2: Administrator Bootstrap

**Files:**
- Create: `src/lib/admin-bootstrap.ts`
- Create: `tests/admin-bootstrap.test.ts`
- Modify: `src/instrumentation-node.ts`

- [ ] **Step 1: Write failing configuration and upsert tests**

```ts
test("admin config requires username and password together", () => {
  assert.equal(parseAdminConfig({}), null);
  assert.throws(
    () => parseAdminConfig({ ADMIN_USERNAME: "root" }),
    /ADMIN_PASSWORD/,
  );
});

test("bootstrap creates or upgrades the configured admin", async () => {
  const repository = createFakeAdminRepository({ username: "root", role: "user" });
  await bootstrapAdmin(
    { ADMIN_USERNAME: "ROOT", ADMIN_PASSWORD: "correct horse battery staple" },
    repository,
  );
  assert.equal(repository.current.username, "root");
  assert.equal(repository.current.role, "admin");
  assert.equal(await verifyPassword("correct horse battery staple", repository.current.password), true);
});
```

- [ ] **Step 2: Run the test and verify RED**

Run: `npx tsx --test tests/admin-bootstrap.test.ts`

Expected: FAIL because the bootstrap module does not exist.

- [ ] **Step 3: Implement validation and idempotent bootstrap**

```ts
export type AdminConfig = { username: string; password: string };

export function parseAdminConfig(env: NodeJS.ProcessEnv): AdminConfig | null {
  const username = env.ADMIN_USERNAME?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;
  if (!username && !password) return null;
  if (!username || !password) throw new Error("ADMIN_USERNAME and ADMIN_PASSWORD must be configured together");
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) throw new Error("ADMIN_USERNAME is invalid");
  if (password.length < 8 || password.length > 128) throw new Error("ADMIN_PASSWORD must contain 8 to 128 characters");
  return { username, password };
}
```

`bootstrapAdmin` hashes the configured password every startup, inserts a missing user, or updates the matching user's role, hash, and `updatedAt`. Export `ensureConfiguredAdmin()` using the real Drizzle repository.

Update node instrumentation in this order:

```ts
import { ensureConfiguredAdmin } from "./lib/admin-bootstrap";
import { registerCron } from "./lib/cron";

await ensureConfiguredAdmin();
if (process.env.DISABLE_CRON !== "true") registerCron();
```

- [ ] **Step 4: Run bootstrap tests and typecheck**

Run: `npx tsx --test tests/admin-bootstrap.test.ts && npx tsc --noEmit`

Expected: both commands PASS.

- [ ] **Step 5: Commit administrator bootstrap**

```bash
git add src/lib/admin-bootstrap.ts src/instrumentation-node.ts tests/admin-bootstrap.test.ts
git commit -m "feat(admin): 从环境变量初始化管理员账号" -m "Constraint: 用户名与密码必须成对配置" -m "Tested: npx tsx --test tests/admin-bootstrap.test.ts && npx tsc --noEmit" -m "Confidence: high" -m "Scope-risk: narrow"
```

### Task 3: Webhook Provider Formatting and Network Safety

**Files:**
- Create: `src/lib/webhook.ts`
- Create: `tests/webhook.test.ts`
- Modify: `src/lib/notification-settings.ts`
- Modify: `tests/notification-settings.test.ts`

- [ ] **Step 1: Write failing provider and masking tests**

```ts
test("detects providers and builds their request formats", () => {
  const message = sampleNotification();
  assert.equal(detectWebhookProvider("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret"), "wecom");
  assert.deepEqual(
    JSON.parse(buildWebhookRequest("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret", message).body),
    { msgtype: "markdown", markdown: { content: formatMarkdown(message) } },
  );
  assert.match(buildWebhookRequest("https://sctapi.ftqq.com/SCTsecret.send", message).body, /title=/);
  assert.deepEqual(JSON.parse(buildWebhookRequest("https://hooks.example.com/a", message).body), message);
});

test("masks callback credentials", () => {
  assert.equal(maskWebhookUrl("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret"), "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=***");
  assert.equal(maskWebhookUrl("https://sctapi.ftqq.com/SCTsecret.send"), "https://sctapi.ftqq.com/***");
});

test("setting views contain only masked callback details", () => {
  const repository = createNotificationSettingsRepository(testDb);
  repository.upsert(7, "https://sctapi.ftqq.com/SCTsecret.send", true);
  assert.deepEqual(repository.getView(7), {
    configured: true,
    enabled: true,
    provider: "serverchan",
    maskedUrl: "https://sctapi.ftqq.com/***",
  });
});
```

- [ ] **Step 2: Run provider tests and verify RED**

Run: `npx tsx --test tests/webhook.test.ts`

Expected: FAIL because provider functions are missing.

- [ ] **Step 3: Implement provider formats**

Define stable types and deterministic formatting:

```ts
export type WebhookProvider = "wecom" | "serverchan" | "generic";
export type CheckinNotification = {
  event: "single" | "user_batch" | "scheduled" | "test";
  occurredAt: string;
  total: number;
  succeeded: number;
  failed: number;
  results: Array<{
    username: string;
    ownerUsername?: string;
    success: boolean;
    message: string;
    balance: number | null;
  }>;
};
```

Use JSON for enterprise WeChat and generic providers. Use `URLSearchParams({ title, desp })` with `application/x-www-form-urlencoded` for Server Chan. Keep titles under 64 characters and include all result lines in Markdown/`desp`.

- [ ] **Step 4: Add failing SSRF and delivery tests**

```ts
test("blocks local and private webhook destinations", async () => {
  await assert.rejects(() => validateWebhookTarget("http://127.0.0.1/hook"), /不允许/);
  await assert.rejects(() => validateWebhookTarget("http://localhost/hook"), /不允许/);
  await assert.rejects(
    () => validateWebhookTarget("https://example.test/hook", async () => ["10.0.0.2"]),
    /不允许/,
  );
});

test("does not follow redirects and reports non-2xx", async () => {
  const fetcher: typeof fetch = async (_input, init) => {
    assert.equal(init?.redirect, "manual");
    return new Response("failure body", { status: 500 });
  };
  const result = await deliverWebhook("https://hooks.example.com/a", sampleNotification(), {
    lookup: async () => ["1.1.1.1"],
    fetcher,
  });
  assert.deepEqual(result, { success: false, provider: "generic", status: 500, error: "回调返回 HTTP 500" });
});
```

- [ ] **Step 5: Implement target validation and bounded delivery**

Implement `validateWebhookTarget` using `dns.promises.lookup(hostname, { all: true, verbatim: true })` by default and `node:net` address parsing. Reject non-HTTP protocols, URL credentials, localhost names, unspecified, loopback, private, carrier-grade NAT, link-local, multicast, and IPv4-mapped private IPv6 addresses.

Implement this dependency-injected API:

```ts
export type WebhookDeliveryResult = {
  success: boolean;
  provider: WebhookProvider;
  status: number | null;
  error: string | null;
};

export async function deliverWebhook(
  url: string,
  message: CheckinNotification,
  deps: {
    lookup?: (hostname: string) => Promise<string[]>;
    fetcher?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<WebhookDeliveryResult>;
```

Pass `redirect: "manual"` and an `AbortSignal.timeout(timeoutMs ?? 10_000)`. Do not consume more than 8 KiB of response data, do not return response bodies, and normalize abort/network errors into safe Chinese summaries.

After `maskWebhookUrl` and `detectWebhookProvider` exist, extend the settings repository with the public safe view:

```ts
export type NotificationSettingView = {
  configured: boolean;
  enabled: boolean;
  provider: WebhookProvider | null;
  maskedUrl: string | null;
};

getView(userId: number): NotificationSettingView;
```

`getView` decrypts only inside the server process and returns the detected provider plus `maskWebhookUrl(url)`; it never returns the full URL.

- [ ] **Step 6: Run all Webhook tests**

Run: `npx tsx --test tests/webhook.test.ts`

Expected: PASS for provider, masking, address policy, timeout, redirect, and non-2xx cases.

- [ ] **Step 7: Commit the Webhook transport**

```bash
git add src/lib/webhook.ts src/lib/notification-settings.ts tests/webhook.test.ts tests/notification-settings.test.ts
git commit -m "feat(notifications): 适配并安全投递 Webhook" -m "Constraint: 不允许访问本机或私有网络目标" -m "Rejected: 允许自定义请求模板 | 会扩大配置复杂度和请求伪造风险" -m "Tested: npx tsx --test tests/webhook.test.ts" -m "Confidence: high" -m "Scope-risk: moderate"
```

### Task 4: Notification Settings and Test APIs

**Files:**
- Create: `src/app/api/notification-settings/route.ts`
- Create: `src/app/api/notification-settings/test/route.ts`
- Create: `src/lib/notification-handlers.ts`
- Modify: `src/lib/client-types.ts`
- Create: `tests/notification-api.test.ts`

- [ ] **Step 1: Write failing handler tests**

Exercise handler factories from `src/lib/notification-handlers.ts` with injected auth, repository, and delivery dependencies; route files only re-export the concrete HTTP methods:

```ts
test("settings handlers scope writes to the authenticated user", async () => {
  const repository = createFakeSettingsRepository();
  const handlers = createNotificationSettingsHandlers({
    authenticate: async () => ({ userId: 12, username: "alice", role: "user" }),
    repository,
  });
  const response = await handlers.PUT(jsonRequest({ url: "https://hooks.example.com/a", enabled: true }));
  assert.equal(response.status, 200);
  assert.equal(repository.lastWrite?.userId, 12);
});

test("test handler sends without saving or notifying administrators", async () => {
  const delivered: string[] = [];
  const response = await createTestNotificationHandler({
    authenticate: async () => ({ userId: 12, username: "alice", role: "user" }),
    deliver: async (url) => { delivered.push(url); return successDelivery(); },
  })(jsonRequest({ url: "https://hooks.example.com/test" }));
  assert.equal(response.status, 200);
  assert.deepEqual(delivered, ["https://hooks.example.com/test"]);
});
```

- [ ] **Step 2: Run API tests and verify RED**

Run: `npx tsx --test tests/notification-api.test.ts`

Expected: FAIL because the routes and handler factories do not exist.

- [ ] **Step 3: Implement authenticated routes and validation**

Use these schemas:

```ts
const saveSchema = z.object({
  url: z.string().trim().url().max(2048).optional(),
  enabled: z.boolean(),
});
const testSchema = z.object({ url: z.string().trim().url().max(2048) });
```

`GET` returns `{ setting }`; `PUT` validates the target before storing and returns the safe view; `DELETE` removes the current user's row. Test delivery returns `{ delivery }` with status 200 on success and 422 on a reachable but rejecting target; invalid or forbidden targets return 400. Neither endpoint accepts `userId`.

Add matching client types:

```ts
export type NotificationSettingView = {
  configured: boolean;
  enabled: boolean;
  provider: "wecom" | "serverchan" | "generic" | null;
  maskedUrl: string | null;
};
export type WebhookDeliveryView = {
  success: boolean;
  provider: "wecom" | "serverchan" | "generic";
  status: number | null;
  error: string | null;
};
```

- [ ] **Step 4: Run API tests and typecheck**

Run: `npx tsx --test tests/notification-api.test.ts && npx tsc --noEmit`

Expected: PASS.

- [ ] **Step 5: Commit settings APIs**

```bash
git add src/app/api/notification-settings/route.ts src/app/api/notification-settings/test/route.ts src/lib/notification-handlers.ts src/lib/client-types.ts tests/notification-api.test.ts
git commit -m "feat(notifications): 提供回调配置与测试接口" -m "Constraint: 测试通知不保存地址且不抄送管理员" -m "Tested: npx tsx --test tests/notification-api.test.ts && npx tsc --noEmit" -m "Confidence: high" -m "Scope-risk: narrow"
```

### Task 5: Recipient Grouping and Check-in Integration

**Files:**
- Create: `src/lib/notification-service.ts`
- Create: `src/lib/checkin-notifications.ts`
- Create: `tests/notification-service.test.ts`
- Create: `tests/checkin-notifications.test.ts`
- Modify: `src/app/api/checkin/route.ts`
- Modify: `src/app/api/accounts/[id]/checkin/route.ts`
- Modify: `src/lib/cron.ts`

- [ ] **Step 1: Write failing recipient and isolation tests**

```ts
test("scheduled notifications group owners and send one platform summary to admins", async () => {
  const sent: Array<{ recipientId: number; total: number }> = [];
  await createNotificationService(fakeDependencies({
    admins: [{ id: 99, username: "root" }],
    owners: new Map([[1, { id: 10, username: "alice" }], [2, { id: 20, username: "bob" }]]),
    deliver: async (recipient, message) => {
      sent.push({ recipientId: recipient.id, total: message.total });
      return successDelivery();
    },
  })).notifyScheduled([result(1, true), result(2, false)]);
  assert.deepEqual(sent, [
    { recipientId: 10, total: 1 },
    { recipientId: 20, total: 1 },
    { recipientId: 99, total: 2 },
  ]);
});

test("administrator ownership is deduplicated and delivery failure does not throw", async () => {
  const sent: number[] = [];
  const summary = await serviceWithAdminOwner(99, async (recipient) => {
    sent.push(recipient.id);
    return failedDelivery("timeout");
  }).notifySingle(99, result(1, true));
  assert.deepEqual(sent, [99]);
  assert.equal(summary.owner?.success, false);
});
```

- [ ] **Step 2: Run service tests and verify RED**

Run: `npx tsx --test tests/notification-service.test.ts`

Expected: FAIL because the notification service does not exist.

- [ ] **Step 3: Implement notification orchestration**

Export the following public API and keep database/fetch dependencies injectable:

```ts
export type NotificationDispatchSummary = {
  owner: WebhookDeliveryResult | null;
  administrators: Array<{ userId: number; delivery: WebhookDeliveryResult }>;
};

export function createNotificationService(deps = productionDependencies) {
  return {
    notifySingle(ownerId: number, result: CheckinServiceResult): Promise<NotificationDispatchSummary>,
    notifyUserBatch(ownerId: number, results: CheckinServiceResult[]): Promise<NotificationDispatchSummary>,
    notifyScheduled(results: CheckinServiceResult[]): Promise<NotificationDispatchSummary[]>,
  };
}
```

Production dependencies query active notification settings, all `users.role = "admin"`, and the owner of each result account. Use a `Map<number, Recipient>` for deduplication. Use `Promise.allSettled` across recipients; convert unexpected errors to failure results and log only user ID, provider, masked URL, status, and safe error.

- [ ] **Step 4: Run orchestration tests**

Run: `npx tsx --test tests/notification-service.test.ts`

Expected: PASS for single, batch, scheduled, admin-owner deduplication, missing/disabled settings, and one-recipient failure.

- [ ] **Step 5: Add failing route/cron wiring assertions**

Add orchestration tests for `src/lib/checkin-notifications.ts` that assert order and exact scope:

```ts
test("single check-in notifies only after check-in resolves", async () => {
  const order: string[] = [];
  const checkinAndNotify = createCheckinNotifications({
    checkin: async () => { order.push("checkin"); return result(1, true); },
    notify: async () => { order.push("notify"); return dispatchSummary(); },
  });
  await checkinAndNotify.single(ownedAccountFixture());
  assert.deepEqual(order, ["checkin", "notify"]);
});
```

- [ ] **Step 6: Wire all three entry points**

Implement `createCheckinNotifications` with `single(account)` and `userBatch(userId)` methods. Each awaits the existing check-in service first, then the matching notification method, and returns `{ result/results, notification: summary.owner }`. Route files delegate to these wrappers. In `runScheduledCheckin`, await `notifyScheduled(results)` before logging completion and returning; the cron API need not expose recipient details.

- [ ] **Step 7: Run integration-focused tests and typecheck**

Run: `npx tsx --test tests/notification-service.test.ts tests/checkin-notifications.test.ts && npx tsc --noEmit`

Expected: PASS; typecheck reports no errors.

- [ ] **Step 8: Commit orchestration**

```bash
git add src/lib/notification-service.ts src/lib/checkin-notifications.ts src/app/api/checkin/route.ts src/app/api/accounts/[id]/checkin/route.ts src/lib/cron.ts tests/notification-service.test.ts tests/checkin-notifications.test.ts
git commit -m "feat(checkin): 在签到完成后分组发送通知" -m "Constraint: 通知失败不得改变签到结果" -m "Directive: 管理员抄送结果不得暴露给普通用户" -m "Tested: npx tsx --test tests/notification-service.test.ts tests/checkin-notifications.test.ts && npx tsc --noEmit" -m "Confidence: high" -m "Scope-risk: broad"
```

### Task 6: Administrator Platform Account API

**Files:**
- Create: `src/lib/admin-accounts.ts`
- Create: `src/app/api/admin/accounts/route.ts`
- Create: `tests/admin-accounts.test.ts`
- Modify: `src/lib/client-types.ts`

- [ ] **Step 1: Write failing role and projection tests**

```ts
test("platform account query rejects non-admin users", async () => {
  const response = await createAdminAccountsHandler({
    authenticate: async () => ({ userId: 1, username: "alice", role: "user" }),
    listAccounts: async () => assert.fail("query must not run"),
  })(new Request("http://localhost/api/admin/accounts"));
  assert.equal(response.status, 403);
});

test("admin account projection excludes credentials", () => {
  const view = toPlatformAccountView(joinedAccountFixture());
  assert.deepEqual(Object.keys(view).sort(), [
    "balance", "createdAt", "id", "isActive", "lastCheckinAt",
    "lastCheckinStatus", "ownerUsername", "username",
  ]);
});
```

- [ ] **Step 2: Run admin account tests and verify RED**

Run: `npx tsx --test tests/admin-accounts.test.ts`

Expected: FAIL because the query and route do not exist.

- [ ] **Step 3: Implement paginated sanitized query and route**

Define the response view:

```ts
export type PlatformAccountView = {
  id: number;
  username: string;
  ownerUsername: string;
  balance: number | null;
  isActive: boolean;
  lastCheckinAt: string | null;
  lastCheckinStatus: string | null;
  createdAt: string;
};
```

Parse `page` as an integer starting at 1 and `pageSize` from 1 to 100 with default 20. Join `accounts.userId` to `users.id`, select only the view fields, order by account creation descending, and return `{ accounts, pagination: { page, pageSize, total } }`. Return 401 when unauthenticated and 403 when `role !== "admin"`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx tsx --test tests/admin-accounts.test.ts && npx tsc --noEmit`

Expected: PASS.

- [ ] **Step 5: Commit administrator query**

```bash
git add src/lib/admin-accounts.ts src/app/api/admin/accounts/route.ts src/lib/client-types.ts tests/admin-accounts.test.ts
git commit -m "feat(admin): 提供全平台账号只读查询" -m "Constraint: 返回值不得包含账号凭证或用户密钥" -m "Tested: npx tsx --test tests/admin-accounts.test.ts && npx tsc --noEmit" -m "Confidence: high" -m "Scope-risk: narrow"
```

### Task 7: Notification Settings UI

**Files:**
- Create: `src/components/settings/notification-settings-form.tsx`
- Create: `src/app/settings/page.tsx`
- Modify: `src/components/layout/sidebar.tsx`
- Modify: `src/components/layout/mobile-nav.tsx`

- [ ] **Step 1: Implement the settings page against the tested API**

Build a single unframed settings section with a compact bordered form. Use `Bell`, `Send`, `Save`, `Trash2`, and `LoaderCircle` Lucide icons. State shape:

```ts
const [setting, setSetting] = useState<NotificationSettingView | null>(null);
const [url, setUrl] = useState("");
const [enabled, setEnabled] = useState(true);
const [action, setAction] = useState<"save" | "test" | "delete" | null>(null);
```

On load, show the masked saved address and provider without putting the saved secret back into the input. Save `{ url: url.trim() || undefined, enabled }`; test requires a newly entered URL and sends `{ url }`; delete requires confirmation. Use Sonner success/error messages and preserve layout dimensions while loading.

- [ ] **Step 2: Add navigation without breaking mobile sizing**

Add `{ href: "/settings", label: "通知", icon: Bell }` to shared user navigation. Replace hard-coded mobile `grid-cols-3` with an inline grid template based on navigation length:

```tsx
<nav
  className="fixed inset-x-0 bottom-0 z-30 grid h-16 border-t bg-white md:hidden"
  style={{ gridTemplateColumns: `repeat(${navigation.length}, minmax(0, 1fr))` }}
>
```

- [ ] **Step 3: Run lint, typecheck, and build**

Run: `npm run lint && npx tsc --noEmit && npm run build`

Expected: all commands PASS; `/settings` appears in the route build output.

- [ ] **Step 4: Verify the settings page in a real browser**

Start an isolated development instance:

```bash
DATABASE_PATH=/tmp/anyrouter-notification-ui.db \
ENCRYPTION_KEY=1111111111111111111111111111111111111111111111111111111111111111 \
JWT_SECRET=test-jwt-secret-with-at-least-32-characters \
ADMIN_USERNAME=admin \
ADMIN_PASSWORD=admin-password-for-local-preview \
DISABLE_CRON=true \
AUTH_COOKIE_SECURE=false \
npm run dev -- --port 3011
```

Use the browser control skill to log in at `http://127.0.0.1:3011/login`, open `/settings`, and capture screenshots at 1440x900 and 390x844. Verify the input, switch, test/save actions, masked state, and mobile navigation neither overlap nor overflow. Keep this server running through Task 8.

- [ ] **Step 5: Commit settings UI**

```bash
git add src/components/settings/notification-settings-form.tsx src/app/settings/page.tsx src/components/layout/sidebar.tsx src/components/layout/mobile-nav.tsx
git commit -m "feat(ui): 增加回调设置与测试页面" -m "Constraint: 已保存的完整回调地址不能返回浏览器" -m "Tested: npm run lint && npx tsc --noEmit && npm run build" -m "Confidence: high" -m "Scope-risk: moderate"
```

### Task 8: Administrator Platform Account UI and Role-aware Chrome

**Files:**
- Create: `src/components/admin/platform-account-list.tsx`
- Create: `src/app/admin/accounts/page.tsx`
- Modify: `src/components/layout/sidebar.tsx`
- Modify: `src/components/layout/mobile-nav.tsx`
- Modify: `src/components/layout/header.tsx`

- [ ] **Step 1: Make navigation role-aware**

Use `useAuth()` in sidebar and mobile navigation. Keep base navigation shared, then append the administrator item only when `user?.role === "admin"`:

```ts
const items = user?.role === "admin"
  ? [...navigation, { href: "/admin/accounts", label: "平台账号", icon: ShieldCheck }]
  : navigation;
```

Use `items.length` for mobile grid tracks. In the header render `管理员` for the admin role and `普通用户` otherwise.

- [ ] **Step 2: Implement the read-only responsive list**

Fetch `/api/admin/accounts?page=${page}&pageSize=20`. On desktop use a dense table with owner, account, balance, automatic state, last check-in, and creation time. On narrow viewports render one repeated bordered item per account without nesting cards. Use icon-only previous/next buttons with `ChevronLeft`/`ChevronRight`, tooltips, stable 36px dimensions, and disabled boundary states.

The page entry must protect direct navigation at the client level while the API remains authoritative:

```tsx
export default function AdminAccountsPage() {
  return <PlatformAccountList />;
}
```

`PlatformAccountList` waits for auth loading, renders a 403-style inline message for a non-admin, and never issues the admin API request for that role.

- [ ] **Step 3: Run lint, typecheck, and build**

Run: `npm run lint && npx tsc --noEmit && npm run build`

Expected: all commands PASS; `/admin/accounts` and `/api/admin/accounts` appear in build output.

- [ ] **Step 4: Verify the administrator page in the running browser**

At `http://127.0.0.1:3011/admin/accounts`, capture 1440x900 and 390x844 screenshots. Verify the administrator-only navigation item, role label, empty/list state, pagination dimensions, table-to-mobile layout transition, and absence of horizontal overflow. Confirm a separately registered normal user neither sees the navigation item nor can load administrator data. Stop the development server after these checks.

- [ ] **Step 5: Commit administrator UI**

```bash
git add src/components/admin/platform-account-list.tsx src/app/admin/accounts/page.tsx src/components/layout/sidebar.tsx src/components/layout/mobile-nav.tsx src/components/layout/header.tsx
git commit -m "feat(ui): 为管理员展示全平台账号" -m "Constraint: 管理员页面保持只读且按角色显示入口" -m "Tested: npm run lint && npx tsc --noEmit && npm run build" -m "Confidence: high" -m "Scope-risk: moderate"
```

### Task 9: Deployment Documentation and Full Verification

**Files:**
- Modify: `.env.example`
- Modify: `docker-compose.yml`
- Modify: `README.md`
- Modify: `docs/deploy.md`

- [ ] **Step 1: Add administrator deployment variables**

Add documented values without real credentials:

```dotenv
# Bootstrap administrator; both values must be configured together
ADMIN_USERNAME=admin
ADMIN_PASSWORD=replace-with-a-strong-admin-password
```

Pass both through Compose using required interpolation:

```yaml
ADMIN_USERNAME: ${ADMIN_USERNAME:?ADMIN_USERNAME is required}
ADMIN_PASSWORD: ${ADMIN_PASSWORD:?ADMIN_PASSWORD is required}
```

Document that changing `ADMIN_PASSWORD` and restarting updates the database hash, and that Webhook URLs are encrypted with `ENCRYPTION_KEY`.

- [ ] **Step 2: Document behavior and supported callbacks**

Update README and deployment docs with:

- settings page location and supported auto-detected services;
- manual and scheduled notification behavior;
- administrator platform account view;
- administrator receives platform-wide summaries;
- HTTP/HTTPS public callback requirement and private-address rejection;
- test notification behavior and the fact that notification failure does not change check-in status.

- [ ] **Step 3: Run focused tests**

Run:

```bash
npx tsx --test \
  tests/admin-bootstrap.test.ts \
  tests/notification-settings.test.ts \
  tests/webhook.test.ts \
  tests/notification-api.test.ts \
  tests/notification-service.test.ts \
  tests/checkin-notifications.test.ts \
  tests/admin-accounts.test.ts
```

Expected: all new tests PASS with zero uncaught errors.

- [ ] **Step 4: Run the complete verification suite**

Run: `npm test && npm run lint && npx tsc --noEmit && npm run build && git diff --check`

Expected: tests, lint, typecheck, production build, and whitespace validation all PASS.

- [ ] **Step 5: Inspect the final diff for secret and scope safety**

Run:

```bash
git diff --name-only
rg -n "ADMIN_PASSWORD=|webhook/send\?key=|sctapi\.ftqq\.com/" \
  .env.example docker-compose.yml README.md docs/deploy.md
```

Expected: only planned files plus pre-existing user changes are present; credential-related matches are documentation syntax or explicit placeholders, never a usable callback key or administrator password.

- [ ] **Step 6: Commit documentation**

```bash
git add .env.example docker-compose.yml README.md docs/deploy.md
git commit -m "docs: 补充管理员与回调通知部署说明" -m "Tested: npm test && npm run lint && npx tsc --noEmit && npm run build && git diff --check" -m "Not-tested: 未向真实第三方回调地址发送自动化测试消息" -m "Confidence: high" -m "Scope-risk: narrow"
```

## Final Acceptance Check

- [ ] A normal user can save, retain, replace, disable, delete, and test one encrypted callback.
- [ ] Enterprise WeChat, Server Chan, and generic Webhooks receive their specified request formats.
- [ ] Single, user-batch, and scheduled check-ins notify the correct owner and administrator recipients.
- [ ] Administrator ownership does not produce duplicate notifications.
- [ ] Callback failure is visible where appropriate but never changes a persisted check-in result.
- [ ] The environment-configured administrator can log in and view sanitized platform accounts with owners.
- [ ] Normal users receive 403 from the administrator API and do not see its navigation item.
- [ ] Existing user-owned worktree edits remain intact.
- [ ] Full tests, lint, typecheck, production build, diff check, and secret scan pass.
