import { Client } from "@microsoft/microsoft-graph-client";
import { getAccessToken } from "../auth/graph-auth";

/**
 * Build a Graph API client that injects a fresh access token on each request.
 * The token is fetched once per client construction — this is fine since a
 * single briefing run completes in under a minute and tokens last ~1 hour.
 */
export async function buildGraphClient(): Promise<Client> {
  const accessToken = await getAccessToken(false);

  return Client.init({
    authProvider: (done) => {
      done(null, accessToken);
    },
  });
}

/**
 * Thin fetch wrapper for Graph endpoints that need pagination or custom
 * retry logic (rate limiting). Uses raw fetch rather than the SDK so we
 * can read response headers directly.
 */
export async function graphFetch<T>(
  url: string,
  accessToken: string,
  retries = 2
): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  });

  if (res.status === 429) {
    if (retries === 0) {
      throw new GraphRateLimitError(url);
    }
    const retryAfter = Number(res.headers.get("Retry-After") ?? "5");
    await Bun.sleep(retryAfter * 1000);
    return graphFetch<T>(url, accessToken, retries - 1);
  }

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Graph API error ${res.status} on ${url}: ${body}`);
  }

  return res.json() as Promise<T>;
}

export class GraphRateLimitError extends Error {
  constructor(url: string) {
    super(`Graph API rate limit exceeded after retries: ${url}`);
    this.name = "GraphRateLimitError";
  }
}

// ── Type definitions for Graph API responses ──────────────────────────────────

export interface GraphCalendar {
  id: string;
  name: string;
  isDefaultCalendar: boolean;
  canEdit: boolean;
}

export interface GraphEvent {
  id: string;
  subject: string;
  bodyPreview: string;
  body: { contentType: string; content: string };
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  location: {
    displayName: string;
    address?: {
      street?: string;
      city?: string;
      state?: string;
      countryOrRegion?: string;
      postalCode?: string;
    };
    coordinates?: { latitude: number; longitude: number };
  };
  attendees: Array<{
    emailAddress: { name: string; address: string };
    type: "required" | "optional" | "resource";
  }>;
  isOnlineMeeting: boolean;
  onlineMeetingUrl: string | null;
  onlineMeeting: { joinUrl: string } | null;
  webLink: string;
  lastModifiedDateTime: string;
  createdDateTime: string;
  isAllDay: boolean;
  isCancelled: boolean;
  seriesMasterId?: string;
}

export interface GraphListResponse<T> {
  value: T[];
  "@odata.nextLink"?: string;
}
