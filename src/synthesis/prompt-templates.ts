import type { EnrichedEvent, BriefingInput } from "../enrichment/types";

/**
 * Serialize one enriched event into a structured text block for the
 * per-meeting card prompt. Keeps only what Claude needs — no raw HTML,
 * no Graph internals.
 */
export function formatEventForPrompt(event: EnrichedEvent): string {
  const lines: string[] = [];

  lines.push(`Subject: ${event.raw.subject}`);
  lines.push(`Calendar: ${event.calendarName}`);
  lines.push(`Time: ${formatTime(event.startLocal)} – ${formatTime(event.endLocal)} (${event.durationMinutes} min)`);

  // Join location
  if (event.virtualLink) {
    lines.push(`Join: ${event.virtualLink.url} [${event.virtualLink.type}]`);
    if (event.staleness.flags.includes("LOCATION_CONTRADICTS_LINK")) {
      lines.push(`Note: event also has a physical address — use the link above`);
    }
  } else if (event.location.canonical) {
    lines.push(`Location: ${event.location.canonical} [${event.location.trust}]`);
  } else if (event.location.original) {
    lines.push(`Location: ${event.location.original} [UNVERIFIED]`);
  } else {
    lines.push(`Location: none`);
  }

  // Attendees
  const external = event.attendees.filter((a) => !a.isInternal && a.type !== "resource");
  const internal = event.attendees.filter((a) => a.isInternal && a.type !== "resource");

  if (external.length > 0) {
    lines.push(
      `External attendees: ${external.map((a) => `${a.name} (${a.company ?? a.domain})`).join(", ")}`
    );
  }
  if (internal.length > 0) {
    lines.push(`Internal attendees: ${internal.map((a) => a.name).join(", ")}`);
  }
  if (event.attendees.length === 0) {
    lines.push(`Attendees: none listed`);
  }

  // Body — plain text preview (cap at 800 chars to keep prompt size sane)
  const body = event.raw.bodyPreview?.trim();
  if (body) {
    lines.push(`Agenda/body: ${body.slice(0, 800)}${body.length > 800 ? "…" : ""}`);
  }

  // Staleness flags
  const flags = event.staleness.flags;
  if (flags.length > 0) {
    lines.push(`Flags: ${flags.join(", ")}`);
  }

  return lines.join("\n");
}

export function perMeetingCardPrompt(event: EnrichedEvent): string {
  return `You are writing a morning briefing for a busy professional.

Given the calendar event below, write a concise meeting prep card.

Include:
- Who is attending (name + company for external attendees)
- Where to join (the verified link or location — not both unless relevant)
- What the meeting is about (max 3 bullets from agenda/body — if no agenda, say so)
- Any issues that need attention (stale location, unverified address, no location set)

Rules:
- Be terse. One sentence per bullet. No filler phrases.
- If the event has no body text, write "No agenda provided."
- Do not invent context not present in the data.
- Format as plain text, not markdown.

EVENT:
${formatEventForPrompt(event)}`;
}

export function dailyNarrativePrompt(input: BriefingInput, cards: string[]): string {
  if (input.events.length === 0) {
    return `Write a one-sentence morning briefing for ${input.date} that says there are no meetings today. Be direct.`;
  }

  const backToBackDesc = input.backToBackPairs
    .map(([a, b]) => `- "${a.raw.subject}" ends at ${formatTime(a.endLocal)}, "${b.raw.subject}" starts at ${formatTime(b.startLocal)}`)
    .join("\n");

  const allFlags = input.events.flatMap((e) =>
    e.staleness.flags.map((f) => `${e.raw.subject}: ${f}`)
  );

  return `You are a trusted EA writing a morning briefing for ${input.date}.

Tone: direct, like someone who tells you what actually matters. No filler.

Write the briefing in this structure:
1. One opening sentence: what kind of day this is (busy, light, back-to-back, all-external, etc.)
2. Each meeting as its prep card (provided below — do not rewrite them, just present them clearly)
3. A closing flags section if there are back-to-back conflicts, missing locations, or stale events (skip if none)

MEETING PREP CARDS (${input.events.length} meetings):
${cards.map((card, i) => `--- Meeting ${i + 1}: ${input.events[i]!.raw.subject} ---\n${card}`).join("\n\n")}

${backToBackDesc ? `BACK-TO-BACK CONFLICTS:\n${backToBackDesc}` : "No back-to-back conflicts."}

${allFlags.length > 0 ? `OTHER FLAGS:\n${allFlags.map((f) => `- ${f}`).join("\n")}` : "No other flags."}

Write in plain text. No markdown headers or bullet symbols — use plain dashes for lists.`;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "UTC", // Graph datetimes are already in the event's timezone
  });
}
