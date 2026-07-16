import { getAuthenticatedUser } from "@/lib/auth";
import {
  createMihomoController,
  getMihomoRuntimeStatus,
  getMihomoSettings,
  getMihomoSettingsView,
} from "@/lib/mihomo";
import { createMihomoHandlers } from "@/lib/mihomo-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const controller = createMihomoController();
const handlers = createMihomoHandlers({
  authenticate: (request) =>
    getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]),
  getSettings: getMihomoSettings,
  applySettings: async () => undefined,
  getRuntimeStatus: getMihomoRuntimeStatus,
  getView: getMihomoSettingsView,
  refresh: async () => undefined,
  testNodes: () => controller.testNodes(),
  selectNode: async (nodeName) => {
    await controller.selectNode(nodeName);
  },
  closeBrowser: async () => undefined,
});

export const POST = handlers.speedTest;
