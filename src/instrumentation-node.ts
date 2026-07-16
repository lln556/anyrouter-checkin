import { registerCron } from "./lib/cron";
import { ensureConfiguredAdmin } from "./lib/admin-bootstrap";

export const nodeRuntimeReady = ensureConfiguredAdmin().then(async () => {
  try {
    const { ensureMihomoRuntimeConfig } = await import("./lib/mihomo");
    await ensureMihomoRuntimeConfig();
  } catch (error) {
    console.error("Mihomo runtime config initialization failed", error);
  }
  if (process.env.DISABLE_CRON !== "true") {
    registerCron();
  }
});
