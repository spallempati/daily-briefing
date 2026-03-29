import { getAccessToken } from "../auth/graph-auth";
import { graphFetch, GraphRateLimitError } from "./graph-client";
import type { GraphCalendar, GraphEvent, GraphListResponse } from "./graph-client";
import { config } from "../config";

export interface CalendarFetchResult {
  calendarId: string;
  calendarName: string;
  events: GraphEvent[];
  status: "ok" | "fetch_failed";
  error?: string;
}

/**
 * Fetch today's events from all calendars.
 *
 * Steps:
 * 1. GET /me/calendars — list all calendars
 * 2. For each calendar, GET /me/calendars/{id}/calendarView with today's
 *    local-midnight-to-local-midnight window, converted to UTC.
 * 3. Follow @odata.nextLink until exhausted.
 * 4. On 429 after retries or other errors, mark that calendar FETCH_FAILED
 *    and continue — do not abort the whole run.
 */
export async function fetchTodayEvents(): Promise<CalendarFetchResult[]> {
  const accessToken = await getAccessToken(false);
  const { start, end } = getTodayWindow(config.BRIEFING_TIMEZONE);

  // Step 1: list all calendars
  const calendarsResponse = await graphFetch<GraphListResponse<GraphCalendar>>(
    "https://graph.microsoft.com/v1.0/me/calendars?$top=50",
    accessToken
  );
  const calendars = calendarsResponse.value;

  // Step 2: fetch events per calendar (parallel)
  const results = await Promise.all(
    calendars.map((cal) => fetchCalendarEvents(cal, start, end, accessToken))
  );

  return results;
}

async function fetchCalendarEvents(
  calendar: GraphCalendar,
  start: string,
  end: string,
  accessToken: string
): Promise<CalendarFetchResult> {
  const events: GraphEvent[] = [];

  const baseUrl =
    `https://graph.microsoft.com/v1.0/me/calendars/${calendar.id}/calendarView` +
    `?startDateTime=${start}&endDateTime=${end}&$top=50` +
    `&$select=id,subject,bodyPreview,body,start,end,location,attendees,` +
    `isOnlineMeeting,onlineMeetingUrl,onlineMeeting,webLink,` +
    `lastModifiedDateTime,createdDateTime,isAllDay,isCancelled,seriesMasterId`;

  let url: string | undefined = baseUrl;

  try {
    while (url) {
      const page: GraphListResponse<GraphEvent> = await graphFetch<GraphListResponse<GraphEvent>>(
        url,
        accessToken
      );
      events.push(...page.value.filter((e: GraphEvent) => !e.isCancelled));
      url = page["@odata.nextLink"];
    }

    return { calendarId: calendar.id, calendarName: calendar.name, events, status: "ok" };
  } catch (err) {
    const message =
      err instanceof GraphRateLimitError
        ? "Rate limit exceeded after retries"
        : String(err);
    return {
      calendarId: calendar.id,
      calendarName: calendar.name,
      events: [],
      status: "fetch_failed",
      error: message,
    };
  }
}

/**
 * Compute the UTC ISO strings for local midnight and local midnight+1 day
 * in the given IANA timezone.
 *
 * Example: timezone = "America/Los_Angeles", today = 2026-03-29
 *   Local midnight = 2026-03-29T00:00:00-07:00 = 2026-03-29T07:00:00Z
 *   Local end      = 2026-03-30T00:00:00-07:00 = 2026-03-30T07:00:00Z
 *
 * Using a fixed T00:00:00Z / T23:59:59Z would query UTC midnight, which
 * would miss early-morning local events and include late events from the
 * prior UTC day — wrong for any non-UTC user.
 */
export function getTodayWindow(timezone: string): { start: string; end: string } {
  // Get the current date in the target timezone
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const localDateStr = formatter.format(now); // "YYYY-MM-DD"

  // Parse local date parts
  const dateParts = localDateStr.split("-");
  const year = Number(dateParts[0]);
  const month = Number(dateParts[1]);
  const day = Number(dateParts[2]);

  // Construct local midnight as a Date by finding the UTC offset at that moment.
  // We create a date string in the target timezone and use it to derive UTC.
  const localMidnight = zonedDateToUTC(year, month, day, 0, 0, 0, timezone);
  const localMidnightNext = zonedDateToUTC(year, month, day + 1, 0, 0, 0, timezone);

  return {
    start: localMidnight.toISOString(),
    end: localMidnightNext.toISOString(),
  };
}

/**
 * Convert a wall-clock date/time in a given IANA timezone to a UTC Date.
 *
 * Technique: format a known UTC epoch in the target timezone, compare to
 * the desired local time, and adjust — this avoids any need for a third-
 * party timezone library (Temporal is still behind a flag in Bun).
 */
function zonedDateToUTC(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timezone: string
): Date {
  // Build an ISO string as if it were UTC and find the offset
  const candidate = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second)
  );

  // Format the candidate in the target timezone to find the actual local time
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hour12: false,
  }).formatToParts(candidate);

  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");

  const localYear = get("year");
  const localMonth = get("month");
  const localDay = get("day");
  const localHour = get("hour") % 24; // Intl can return 24 for midnight
  const localMinute = get("minute");
  const localSecond = get("second");

  // Difference between what we wanted and what the candidate local time is
  const diffMs =
    Date.UTC(year, month - 1, day, hour, minute, second) -
    Date.UTC(localYear, localMonth - 1, localDay, localHour, localMinute, localSecond);

  return new Date(candidate.getTime() + diffMs);
}
