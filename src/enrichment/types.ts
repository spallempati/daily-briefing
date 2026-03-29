import type { GraphEvent } from "../calendar/graph-client";
import type { ExtractedLink } from "./link-extractor";
import type { StalenessResult } from "./stale-detector";
import type { LocationResult } from "./location-enricher";
import type { EnrichedAttendee } from "./attendee-enricher";

/**
 * A fully enriched calendar event — the contract between the enrichment
 * pipeline and the Claude synthesis layer.
 */
export interface EnrichedEvent {
  raw: GraphEvent;
  calendarName: string;

  // Enrichment outputs
  virtualLink: ExtractedLink | null;
  location: LocationResult;
  staleness: StalenessResult;
  attendees: EnrichedAttendee[];

  // Derived convenience fields
  startLocal: string;   // ISO string, original Graph timezone
  endLocal: string;
  durationMinutes: number;
}

/**
 * The full briefing payload passed to the daily narrative generator.
 */
export interface BriefingInput {
  date: string;           // "Monday, March 29 2026"
  timezone: string;       // IANA timezone string from config
  events: EnrichedEvent[];
  backToBackPairs: Array<[EnrichedEvent, EnrichedEvent]>; // pairs with <15 min gap
}
