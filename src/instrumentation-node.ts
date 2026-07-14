import { registerCron } from "./lib/cron";
import { ensureConfiguredAdmin } from "./lib/admin-bootstrap";

export const nodeRuntimeReady = ensureConfiguredAdmin().then(() => {
  if (process.env.DISABLE_CRON !== "true") {
    registerCron();
  }
});
