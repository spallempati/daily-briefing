import type { GraphEvent } from "../calendar/graph-client";

export type MeetingLinkType =
  | "teams"
  | "zoom"
  | "meet"
  | "webex"
  | "gotomeeting"
  | "skype"
  | "unknown";

export interface ExtractedLink {
  url: string;
  type: MeetingLinkType;
  source: "location" | "body" | "onlineMeeting";
}

// Ordered by priority — more specific patterns first
const LINK_PATTERNS: Array<{ type: MeetingLinkType; pattern: RegExp }> = [
  {
    type: "teams",
    pattern:
      /https:\/\/teams\.microsoft\.com\/l\/meetup-join\/[^\s"'<>)]+/gi,
  },
  {
    type: "teams",
    pattern: /https:\/\/teams\.live\.com\/meet\/[^\s"'<>)]+/gi,
  },
  {
    type: "zoom",
    pattern: /https:\/\/[\w.-]*zoom\.us\/j\/[\w?=&]+/gi,
  },
  {
    type: "zoom",
    pattern: /https:\/\/[\w.-]*zoom\.us\/s\/[\w?=&]+/gi,
  },
  {
    type: "meet",
    pattern: /https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/gi,
  },
  {
    type: "webex",
    pattern: /https:\/\/[\w.-]*webex\.com\/meet\/[^\s"'<>)]+/gi,
  },
  {
    type: "webex",
    pattern: /https:\/\/[\w.-]*webex\.com\/j\/[^\s"'<>)]+/gi,
  },
  {
    type: "gotomeeting",
    pattern: /https:\/\/[\w.-]*gotomeeting\.com\/join\/[\w]+/gi,
  },
  {
    type: "skype",
    pattern: /https:\/\/join\.skype\.com\/[^\s"'<>)]+/gi,
  },
];

// Priority order for choosing the best link when multiple are found
const TYPE_PRIORITY: MeetingLinkType[] = [
  "teams",
  "zoom",
  "meet",
  "webex",
  "gotomeeting",
  "skype",
  "unknown",
];

/**
 * Extract all virtual meeting links from an event's location, body, and
 * Graph-native onlineMeeting field. Returns a deduplicated list ordered
 * by source priority (onlineMeeting > location > body) and type priority.
 */
export function extractLinks(event: GraphEvent): ExtractedLink[] {
  const found: ExtractedLink[] = [];

  // 1. Graph-native join URL — most authoritative
  const nativeUrl =
    event.onlineMeeting?.joinUrl ?? event.onlineMeetingUrl ?? null;
  if (nativeUrl) {
    found.push({
      url: cleanUrl(nativeUrl),
      type: detectType(nativeUrl),
      source: "onlineMeeting",
    });
  }

  // 2. Location field — often contains a join URL for virtual events
  if (event.location?.displayName) {
    extractFromText(event.location.displayName, "location", found);
  }

  // 3. Body — HTML or plain text
  const bodyText =
    event.body.contentType === "html"
      ? stripHtml(event.body.content)
      : event.body.content;
  extractFromText(bodyText, "body", found);

  // Deduplicate by URL, keeping the highest-priority source
  return dedup(found);
}

/**
 * Return the single best link for display in a prep card.
 * Prefers onlineMeeting > location > body, then by meeting type priority.
 */
export function bestLink(event: GraphEvent): ExtractedLink | null {
  const links = extractLinks(event);
  if (links.length === 0) return null;

  return links.sort((a, b) => {
    const sourcePriority = { onlineMeeting: 0, location: 1, body: 2 };
    const srcDiff = sourcePriority[a.source] - sourcePriority[b.source];
    if (srcDiff !== 0) return srcDiff;
    return TYPE_PRIORITY.indexOf(a.type) - TYPE_PRIORITY.indexOf(b.type);
  })[0] ?? null;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function extractFromText(
  text: string,
  source: ExtractedLink["source"],
  into: ExtractedLink[]
): void {
  for (const { type, pattern } of LINK_PATTERNS) {
    const matches = text.matchAll(pattern);
    for (const match of matches) {
      into.push({ url: cleanUrl(match[0]), type, source });
    }
    // Reset lastIndex since patterns use /g flag
    pattern.lastIndex = 0;
  }
}

function detectType(url: string): MeetingLinkType {
  for (const { type, pattern } of LINK_PATTERNS) {
    if (pattern.test(url)) {
      pattern.lastIndex = 0;
      return type;
    }
    pattern.lastIndex = 0;
  }
  return "unknown";
}

/**
 * Flatten HTML to plain text, preserving href attribute values so URL
 * patterns can match them.
 *
 * Outlook often puts the Teams/Zoom join URL only inside an <a href>
 * with display text "Click here" — we must extract hrefs *before* the
 * tag-stripping pass, otherwise they disappear inside `<a ...>`.
 */
function stripHtml(html: string): string {
  // Pull all href values out and append them as plain text after the HTML
  const hrefs: string[] = [];
  html.replace(/href=["']([^"']+)["']/gi, (_, url: string) => {
    hrefs.push(decodeURIComponent(url));
    return _;
  });

  const plainText = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, " ")
    .trim();

  // Append extracted hrefs so regex passes over them
  return hrefs.length > 0 ? `${plainText} ${hrefs.join(" ")}` : plainText;
}

/** Remove trailing punctuation that commonly appears after URLs in body text. */
function cleanUrl(url: string): string {
  return url.replace(/[.,;:!?)]+$/, "");
}

function dedup(links: ExtractedLink[]): ExtractedLink[] {
  const seen = new Set<string>();
  return links.filter((l) => {
    if (seen.has(l.url)) return false;
    seen.add(l.url);
    return true;
  });
}
