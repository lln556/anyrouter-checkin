# Mihomo Managed Retry Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Run Mihomo inside the Docker Compose deployment, let administrators configure an encrypted subscription URL, retry risk-controlled check-ins on a different node, and expose attempt/node audit data only to administrators.

**Architecture:** Add an internal-only Mihomo sidecar with a shared runtime config directory and REST controller. The Next.js service owns encrypted subscription settings, writes/reloads Mihomo configuration, serializes managed check-ins while rotating nodes, and stores every attempt in SQLite before persisting one final check-in result. Existing external `PROXY_URL` behavior remains the fallback when managed Mihomo is disabled.

**Tech Stack:** Next.js 14 route handlers, TypeScript, Drizzle/SQLite, Playwright, Mihomo REST API, Docker Compose, YAML.

---

### Task 1: Persist managed proxy settings and check-in attempts

**Files:**
- Modify: `src/lib/db/schema.ts`
- Modify: `src/lib/db/index.ts`
- Test: `tests/mihomo-settings.test.ts`

**Steps:**
1. Add `checkin_attempts` with operation/account/user IDs, attempt number, node name/type, outbound IP, HTTP status, success, message, duration, and timestamp.
2. Add `operation_id`, `attempt_count`, `proxy_node`, and `proxy_ip` columns to `checkin_logs`.
3. Extend idempotent runtime initialization and indexes.
4. Write an in-memory SQLite test proving initialization and attempt inserts are idempotent.
5. Run `npm test -- tests/mihomo-settings.test.ts`; expect PASS.

### Task 2: Add Mihomo configuration and controller service

**Files:**
- Create: `src/lib/mihomo.ts`
- Create: `tests/mihomo.test.ts`
- Modify: `src/instrumentation-node.ts`
- Modify: `src/lib/playwright-browser.ts`
- Modify: `package.json`

**Steps:**
1. Add `yaml` for structured Mihomo config generation.
2. Implement subscription URL validation, encrypted repository storage, safe masked views, runtime config generation, atomic file writes, and controller reload.
3. Implement controller status, current node, node candidate listing, node switching, and outbound-IP lookup helpers with bounded timeouts.
4. Make Playwright select `MIHOMO_PROXY_URL` only when managed mode is enabled; otherwise preserve the existing proxy resolution.
5. Initialize the direct fallback config before cron registration.
6. Test validation, config generation without secret leakage in views, controller parsing, rotation order, and fallback proxy selection.
7. Run `npm test -- tests/mihomo.test.ts`; expect PASS.

### Task 3: Implement risk-control retry orchestration and audit logging

**Files:**
- Create: `src/lib/checkin-retry.ts`
- Create: `tests/checkin-retry.test.ts`
- Modify: `src/lib/checkin-service.ts`
- Modify: `src/lib/anyrouter.ts`

**Steps:**
1. Extract a dependency-injected retry runner that retries only status 403 or recognized risk-control messages.
2. Before each managed attempt, capture current node metadata and optional outbound IP.
3. On retryable failure, rotate to the next healthy node, wait a short bounded delay, and retry up to the administrator setting.
4. Serialize managed operations with an in-process mutex because Mihomo node selection is global.
5. Persist every attempt and one final check-in log carrying operation ID, attempt count, final node, and final IP.
6. Preserve single-attempt behavior when Mihomo is disabled or the failure is authentication-related.
7. Test immediate success, 403 then success, exhausted nodes, non-retryable authentication failure, max retry enforcement, and attempt metadata.
8. Run `npm test -- tests/checkin-retry.test.ts`; expect PASS.

### Task 4: Add administrator settings and audit APIs

**Files:**
- Create: `src/app/api/admin/settings/mihomo/route.ts`
- Create: `src/app/api/admin/settings/mihomo/refresh/route.ts`
- Create: `src/app/api/admin/checkin-attempts/route.ts`
- Create: `src/lib/admin-checkin-attempts.ts`
- Create: `tests/admin-checkin-attempts.test.ts`
- Modify: `src/lib/client-types.ts`

**Steps:**
1. Add admin-only GET/PUT settings handlers for enabled state, subscription replacement, and max retries.
2. Never return the plaintext subscription URL; return only a masked URL and runtime status.
3. Add an admin-only refresh/reload endpoint.
4. Add paginated attempt audit queries joined to account owner and account names.
5. Test 401/403 behavior, safe response fields, pagination, deterministic ordering, and absence of Session/subscription secrets.
6. Run the focused tests; expect PASS.

### Task 5: Build administrator UI

**Files:**
- Create: `src/components/admin/mihomo-settings-panel.tsx`
- Create: `src/components/admin/checkin-attempt-list.tsx`
- Modify: `src/components/admin/admin-control-panel.tsx`
- Modify: `src/components/admin/platform-account-list.tsx`
- Modify: `tests/admin-ui.test.ts`

**Steps:**
1. Add a managed proxy panel with enable switch, write-only subscription input, retry count selector, current node/IP, node count, save, and refresh actions.
2. Keep the existing external proxy control available as fallback.
3. Add a paginated administrator audit table with time, owner/account, attempt number, node, outbound IP, duration, status, and message.
4. Ensure mobile tables scroll intentionally without page overflow.
5. Extend source-level UI tests and run them; expect PASS.

### Task 6: Add the internal Mihomo container and deployment docs

**Files:**
- Modify: `docker-compose.yml`
- Modify: `.env.example`
- Modify: `README.md`
- Modify: `docs/deploy.md`

**Steps:**
1. Add `mihomo` using a pinned MetaCubeX image, shared `./data/mihomo`, no published ports, health check, and restart policy.
2. Add internal controller/proxy/config environment variables to the web service and make it depend on Mihomo health.
3. Document Clash-format subscription requirements, encrypted database storage, runtime config sensitivity, retry semantics, and fallback behavior.
4. Validate with `docker compose config --quiet`; expect exit 0 without printing secrets.

### Task 7: Full verification and deployment

**Files:**
- Test: all `tests/**/*.test.ts`

**Steps:**
1. Run `npm run lint`; expect no warnings or errors.
2. Run `npx tsc --noEmit` with the test database environment; expect exit 0.
3. Run `npm test`; expect all tests passing.
4. Run `npm run build`; expect the `/api/admin/settings/mihomo` and `/api/admin/checkin-attempts` routes in the production output.
5. Back up SQLite with its online backup API.
6. Run `docker compose up -d --build --remove-orphans` and wait for both services to become healthy.
7. Configure/reload through the administrator UI only when a subscription exists; otherwise verify external proxy fallback remains active.
8. Use Playwright at desktop and mobile widths to verify settings and audit UI without exposing the subscription URL.
