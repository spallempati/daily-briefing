import { Cron } from "croner";
import { config, parseBriefingTime } from "../config";

/**
 * Schedule the briefing pipeline to run daily at BRIEFING_TIME in
 * BRIEFING_TIMEZONE.
 *
 * croner accepts an IANA timezone string directly:
 *   new Cron("0 7 * * *", { timezone: "America/Los_Angeles" }, fn)
 *
 * BRIEFING_TIME is "HH:MM" — we convert to a cron expression.
 * e.g. "07:00" → "0 7 * * *"
 */
export function scheduleBriefing(runFn: () => Promise<void>): Cron {
  const { hour, minute } = parseBriefingTime(config.BRIEFING_TIME);
  const cronExpr = `${minute} ${hour} * * *`;

  console.log(
    `Scheduler: briefing will run at ${config.BRIEFING_TIME} ${config.BRIEFING_TIMEZONE} (cron: "${cronExpr}")`
  );

  const job = new Cron(
    cronExpr,
    { timezone: config.BRIEFING_TIMEZONE, protect: true },
    async () => {
      console.log(`[cron] Running briefing at ${new Date().toISOString()}`);
      try {
        await runFn();
        console.log("[cron] Briefing completed.");
      } catch (err) {
        console.error("[cron] Briefing failed:", err);
      }
    }
  );

  return job;
}
