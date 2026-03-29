import type { BriefingOutput } from "../synthesis/briefing-generator";

// In-memory cache of the last generated briefing — updated by cron and /refresh
let lastBriefing: BriefingOutput | null = null;
let lastGeneratedAt: Date | null = null;

export function setCachedBriefing(briefing: BriefingOutput): void {
  lastBriefing = briefing;
  lastGeneratedAt = new Date();
}

/**
 * Start the Bun.serve web server.
 *
 * GET  /         — renders the last cached briefing as HTML
 * POST /refresh  — triggers a fresh pipeline run, returns updated briefing
 *
 * The `runPipeline` callback is injected by index.ts to avoid circular deps.
 */
export function startWebServer(
  port: number,
  runPipeline: () => Promise<BriefingOutput>
): void {
  Bun.serve({
    port,
    hostname: "127.0.0.1", // localhost only — not exposed on VPS/shared machines
    async fetch(req) {
      const url = new URL(req.url);

      if (req.method === "GET" && url.pathname === "/") {
        return handleGet();
      }

      if (req.method === "POST" && url.pathname === "/refresh") {
        return handleRefresh(runPipeline);
      }

      return new Response("Not found", { status: 404 });
    },
  });

  console.log(`Web server running at http://localhost:${port}`);
}

function handleGet(): Response {
  if (!lastBriefing) {
    return new Response(
      `<html><body style="font-family:sans-serif;padding:24px;">
        <h2>No briefing yet</h2>
        <p>The briefing hasn't run yet today. <a href="/refresh">Click here to generate one now.</a></p>
        <form method="POST" action="/refresh" style="margin-top:16px;">
          <button type="submit" style="padding:8px 16px;background:#0078d4;color:white;border:none;border-radius:4px;cursor:pointer;">
            Generate Briefing
          </button>
        </form>
      </body></html>`,
      { headers: { "Content-Type": "text/html" } }
    );
  }

  const age = lastGeneratedAt
    ? `Generated ${formatAge(lastGeneratedAt)} ago`
    : "Generated just now";

  return new Response(renderPage(lastBriefing, age), {
    headers: { "Content-Type": "text/html" },
  });
}

async function handleRefresh(
  runPipeline: () => Promise<BriefingOutput>
): Promise<Response> {
  try {
    console.log("[refresh] Running pipeline...");
    const briefing = await runPipeline();
    setCachedBriefing(briefing);
    return new Response(renderPage(briefing, "Just generated"), {
      headers: { "Content-Type": "text/html" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[refresh] Pipeline failed:", message);
    return new Response(
      `<html><body style="font-family:sans-serif;padding:24px;">
        <h2 style="color:red;">Refresh failed</h2>
        <pre>${escHtml(message)}</pre>
        <a href="/">Back</a>
      </body></html>`,
      { status: 500, headers: { "Content-Type": "text/html" } }
    );
  }
}

function renderPage(briefing: BriefingOutput, subtitle: string): string {
  const cards =
    briefing.cards.length === 0
      ? `<p style="color:#555;">No meetings today.</p>`
      : briefing.cards
          .map(
            (card, i) => `
      <div style="margin:20px 0;padding:14px;border-left:3px solid #0078d4;background:#f9f9f9;">
        <p style="margin:0 0 6px;font-size:12px;color:#888;">Meeting ${i + 1}</p>
        <pre style="margin:0;white-space:pre-wrap;font-family:sans-serif;font-size:14px;line-height:1.5;">${escHtml(card)}</pre>
      </div>`
          )
          .join("");

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Daily Briefing — ${escHtml(briefing.date)}</title>
  <style>body{margin:0;padding:24px;font-family:sans-serif;font-size:14px;line-height:1.6;color:#222;max-width:680px;}</style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
    <div>
      <h2 style="margin:0;font-size:18px;color:#0078d4;">Daily Briefing</h2>
      <p style="margin:2px 0 0;font-size:12px;color:#888;">${escHtml(briefing.date)} &middot; ${escHtml(subtitle)}</p>
    </div>
    <form method="POST" action="/refresh">
      <button type="submit" style="padding:6px 14px;background:#0078d4;color:white;border:none;border-radius:4px;cursor:pointer;font-size:13px;">
        Refresh
      </button>
    </form>
  </div>

  <pre style="margin:0 0 24px;white-space:pre-wrap;font-size:14px;line-height:1.6;">${escHtml(briefing.narrative)}</pre>

  ${briefing.cards.length > 0 ? `<h3 style="margin:0 0 8px;font-size:15px;border-bottom:1px solid #ddd;padding-bottom:6px;">Meeting Cards</h3>` : ""}
  ${cards}
</body>
</html>`;
}

function formatAge(date: Date): string {
  const mins = Math.floor((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return "less than a minute";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const hrs = Math.floor(mins / 60);
  return `${hrs} hour${hrs === 1 ? "" : "s"}`;
}

function escHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
