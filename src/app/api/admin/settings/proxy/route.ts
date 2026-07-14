import { getAuthenticatedUser } from "@/lib/auth";
import {
  createAdminSettingsRepository,
  createProxySettingsHandlers,
} from "@/lib/admin-settings";
import { closeBrowser } from "@/lib/playwright-browser";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createProxySettingsHandlers({
  authenticate: (request) => getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]),
  repository: createAdminSettingsRepository(),
  closeBrowser,
});

export const GET = handlers.GET;
export const PUT = handlers.PUT;
