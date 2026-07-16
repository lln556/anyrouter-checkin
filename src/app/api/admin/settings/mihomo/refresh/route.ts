import { getAuthenticatedUser } from "@/lib/auth";
import { closeBrowser } from "@/lib/playwright-browser";
import {
  createMihomoController,
  getMihomoRuntimeStatus,
  getMihomoSettings,
  getMihomoSettingsView,
  writeMihomoConfig,
} from "@/lib/mihomo";
import { createMihomoHandlers } from "@/lib/mihomo-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createMihomoHandlers({
  authenticate: (request) =>
    getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]),
  getSettings: getMihomoSettings,
  applySettings: async () => undefined,
  getRuntimeStatus: getMihomoRuntimeStatus,
  getView: getMihomoSettingsView,
  refresh: async () => {
    writeMihomoConfig();
    const controller = createMihomoController();
    await controller.reload();
    await controller.refreshProvider();
  },
  testNodes: async () => [],
  selectNode: async () => undefined,
  closeBrowser,
});

export const POST = handlers.refresh;
