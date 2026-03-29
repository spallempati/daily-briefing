import { fetchTodayEvents } from "./calendar/event-fetcher";
import { buildBriefingInput } from "./enrichment/pipeline";
import { generateBriefing } from "./synthesis/briefing-generator";
import { sendBriefingEmail, sendAuthFailureEmail } from "./delivery/email-sender";
import { startWebServer, setCachedBriefing } from "./delivery/web-server";
import { scheduleBriefing } from "./scheduler/cron";
import { AuthExpiredError } from "./auth/graph-auth";

const WEB_PORT = Number(process.env.PORT ?? 3000);

/**
 * Core pipeline: fetch → enrich → synthesize → deliver.
 * Used by both the cron job and the /refresh endpoint.
 */
export async function runPipeline(): Promise<import("./synthesis/briefing-generator").BriefingOutput> {
  console.log("[pipeline] Fetching events...");
  const results = await fetchTodayEvents();

  const totalEvents = results.reduce((n, r) => n + r.events.length, 0);
  const failedCalendars = results.filter((r) => r.status === "fetch_failed");

  if (failedCalendars.length > 0) {
    console.warn(
      `[pipeline] ${failedCalendars.length} calendar(s) failed to fetch:`,
      failedCalendars.map((r) => `${r.calendarName}: ${r.error}`).join(", ")
    );
  }

  console.log(`[pipeline] ${totalEvents} event(s) across ${results.length} calendar(s)`);

  console.log("[pipeline] Enriching events...");
  const input = await buildBriefingInput(results, new Date());

  console.log("[pipeline] Generating briefing with Claude...");
  const briefing = await generateBriefing(input);

  // Cache first — briefing is available at localhost:3000 even if email fails
  setCachedBriefing(briefing);

  console.log("[pipeline] Sending email...");
  try {
    await sendBriefingEmail(briefing);
  } catch (emailErr) {
    console.error("[pipeline] Email delivery failed (briefing still cached at localhost:3000):", emailErr);
  }

  console.log("[pipeline] Done.");

  return briefing;
}

/**
 * Wrapper for the cron job — catches AuthExpiredError and sends a
 * notification email instead of crashing the process.
 */
async function runPipelineWithAuthGuard(): Promise<void> {
  try {
    await runPipeline();
  } catch (err) {
    if (err instanceof AuthExpiredError) {
      console.error("[auth] Token expired:", err.message);
      try {
        await sendAuthFailureEmail(err.message);
        console.log("[auth] Auth failure notification sent.");
      } catch (emailErr) {
        // SMTP also failed — log to stderr and continue
        console.error("[auth] Failed to send auth failure email:", emailErr);
        process.stderr.write(
          `[auth] CRITICAL: Graph token expired and auth failure email could not be sent.\n` +
            `Run 'bun run auth' to re-authenticate.\nOriginal error: ${err.message}\n`
        );
      }
    } else {
      // Unexpected error — re-throw so cron logs it
      throw err;
    }
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────

console.log("daily-briefing starting...");

// Start the web server (always on)
startWebServer(WEB_PORT, runPipeline);

// Schedule the daily cron job
scheduleBriefing(runPipelineWithAuthGuard);

console.log(
  `Ready. Briefing runs at ${process.env.BRIEFING_TIME ?? "07:00"} ${process.env.BRIEFING_TIMEZONE ?? "America/Los_Angeles"}.`
);
console.log(`Open http://localhost:${WEB_PORT} to view or refresh the briefing.`);
