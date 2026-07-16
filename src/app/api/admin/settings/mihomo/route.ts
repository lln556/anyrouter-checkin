import { getAuthenticatedUser } from "@/lib/auth";
import { closeBrowser } from "@/lib/playwright-browser";
import {
  applyMihomoSettings,
  getMihomoRuntimeStatus,
  getMihomoSettings,
  getMihomoSettingsView,
} from "@/lib/mihomo";
import { createMihomoHandlers } from "@/lib/mihomo-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createMihomoHandlers({
  authenticate: (request) =>
    getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]),
  getSettings: getMihomoSettings,
  applySettings: applyMihomoSettings,
  getRuntimeStatus: getMihomoRuntimeStatus,
  getView: getMihomoSettingsView,
  refresh: async () => undefined,
  testNodes: async () => [],
  selectNode: async () => undefined,
  closeBrowser,
});

export const GET = handlers.GET;
export const PUT = handlers.PUT;
