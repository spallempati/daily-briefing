import type { GraphEvent } from "../calendar/graph-client";

export type StalenessFlag =
  | "STALE_NOT_UPDATED" // Created long ago, last modified >7d before the event
  | "LOCATION_EMPTY"   // No location and no virtual link
  | "LOCATION_CONTRADICTS_LINK"; // Physical address AND virtual link — link takes precedence

export interface StalenessResult {
  isStale: boolean;
  flags: StalenessFlag[];
}

/**
 * Flag events whose metadata is likely stale or incomplete.
 *
 * STALE_NOT_UPDATED: event was created >30 days ago AND last modified
 * more than 7 days before the event start. The 7-day window allows for
 * last-minute updates (room changes, link additions) to clear the flag.
 *
 * LOCATION_EMPTY: no location.displayName and no virtual meeting link
 * was found — the event has nowhere to go.
 *
 * LOCATION_CONTRADICTS_LINK: location looks like a physical address but
 * the body/onlineMeeting also has a virtual join link. The link should
 * be used; the physical address may be outdated.
 */
export function detectStaleness(
  event: GraphEvent,
  hasVirtualLink: boolean
): StalenessResult {
  const flags: StalenessFlag[] = [];
  const now = Date.now();
  const created = new Date(event.createdDateTime).getTime();
  const modified = new Date(event.lastModifiedDateTime).getTime();
  const eventStart = new Date(event.start.dateTime).getTime();

  // STALE_NOT_UPDATED: old event that hasn't been touched recently
  const AGE_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
  const UPDATE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;  // 7 days before event

  if (
    now - created > AGE_THRESHOLD_MS &&
    eventStart - modified > UPDATE_WINDOW_MS
  ) {
    flags.push("STALE_NOT_UPDATED");
  }

  // LOCATION_EMPTY: no location and no virtual link
  const hasPhysicalLocation =
    event.location?.displayName?.trim().length > 0 &&
    !looksLikeUrl(event.location.displayName);

  if (!hasPhysicalLocation && !hasVirtualLink) {
    flags.push("LOCATION_EMPTY");
  }

  // LOCATION_CONTRADICTS_LINK: physical address alongside a virtual link
  if (hasPhysicalLocation && hasVirtualLink) {
    flags.push("LOCATION_CONTRADICTS_LINK");
  }

  return {
    isStale: flags.length > 0,
    flags,
  };
}

function looksLikeUrl(text: string): boolean {
  return /^https?:\/\//i.test(text.trim());
}
