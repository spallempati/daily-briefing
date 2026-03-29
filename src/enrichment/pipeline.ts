import type { GraphEvent } from "../calendar/graph-client";
import type { CalendarFetchResult } from "../calendar/event-fetcher";
import { bestLink } from "./link-extractor";
import { detectStaleness } from "./stale-detector";
import { enrichLocation } from "./location-enricher";
import { enrichAttendees } from "./attendee-enricher";
import type { EnrichedEvent, BriefingInput } from "./types";
import { config, parseBriefingTime } from "../config";

/**
 * Run the full enrichment pipeline over all fetched calendar results.
 * Returns a BriefingInput ready for Claude synthesis.
 */
export async function buildBriefingInput(
  results: CalendarFetchResult[],
  date: Date
): Promise<BriefingInput> {
  // Flatten events from all calendars, tagging each with its calendar name
  const pairs: Array<{ event: GraphEvent; calendarName: string }> = [];
  for (const result of results) {
    if (result.status === "ok") {
      for (const event of result.events) {
        pairs.push({ event, calendarName: result.calendarName });
      }
    }
  }

  // Sort by start time
  pairs.sort(
    (a, b) =>
      new Date(a.event.start.dateTime).getTime() -
      new Date(b.event.start.dateTime).getTime()
  );

  // Enrich each event — location geocoding is the only async call
  const enriched = await Promise.all(
    pairs.map(({ event, calendarName }) => enrichEvent(event, calendarName))
  );

  return {
    date: formatDate(date, config.BRIEFING_TIMEZONE),
    timezone: config.BRIEFING_TIMEZONE,
    events: enriched,
    backToBackPairs: detectBackToBack(enriched),
  };
}

async function enrichEvent(
  event: GraphEvent,
  calendarName: string
): Promise<EnrichedEvent> {
  const virtualLink = bestLink(event);
  const location = await enrichLocation(event.location?.displayName ?? "");
  const staleness = detectStaleness(event, virtualLink !== null);
  const attendees = enrichAttendees(event);

  const startMs = new Date(event.start.dateTime).getTime();
  const endMs = new Date(event.end.dateTime).getTime();

  return {
    raw: event,
    calendarName,
    virtualLink,
    location,
    staleness,
    attendees,
    startLocal: event.start.dateTime,
    endLocal: event.end.dateTime,
    durationMinutes: Math.round((endMs - startMs) / 60000),
  };
}

/**
 * Find consecutive event pairs with less than 15 minutes between end and
 * next start — these are flagged in the briefing as back-to-back.
 */
function detectBackToBack(
  events: EnrichedEvent[]
): Array<[EnrichedEvent, EnrichedEvent]> {
  const pairs: Array<[EnrichedEvent, EnrichedEvent]> = [];
  for (let i = 0; i < events.length - 1; i++) {
    const curr = events[i]!;
    const next = events[i + 1]!;
    const gapMs =
      new Date(next.startLocal).getTime() - new Date(curr.endLocal).getTime();
    if (gapMs < 15 * 60 * 1000) {
      pairs.push([curr, next]);
    }
  }
  return pairs;
}

function formatDate(date: Date, timezone: string): string {
  return date.toLocaleDateString("en-US", {
    timeZone: timezone,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}
