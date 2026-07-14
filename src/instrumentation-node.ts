import { registerCron } from "./lib/cron";

if (process.env.DISABLE_CRON !== "true") {
  registerCron();
}
