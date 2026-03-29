import { config } from "../config";
import type { GraphEvent } from "../calendar/graph-client";

export interface EnrichedAttendee {
  name: string;
  email: string;
  type: "required" | "optional" | "resource";
  company: string | null;   // Derived from email domain; null for internal/unknown
  domain: string;
  isInternal: boolean;
}

/**
 * Enrich event attendees with company context derived from email domains.
 *
 * Internal attendees (email domain matches INTERNAL_DOMAIN config) are
 * marked isInternal=true and get no company name — they don't need context.
 *
 * For external attendees, the company name is derived from the domain:
 *   "alice@acme-corp.com" → "Acme Corp"
 *   "bob@mail.google.com" → "Google"  (strip common mail. subdomains)
 *
 * No API call is made — domain-to-company is a best-effort heuristic.
 * A web search enrichment layer can be added later for deeper context.
 */
export function enrichAttendees(event: GraphEvent): EnrichedAttendee[] {
  return event.attendees
    .filter((a) => a.emailAddress.address) // Skip attendees with no email
    .map((a) => {
      const email = a.emailAddress.address.toLowerCase();
      const name = a.emailAddress.name || email;
      const domain = extractDomain(email);
      const isInternal = isInternalDomain(domain);

      return {
        name,
        email,
        type: a.type,
        company: isInternal ? null : domainToCompany(domain),
        domain,
        isInternal,
      };
    });
}

/**
 * Return only external attendees — useful for the prep card company context
 * section. Resource attendees (rooms, equipment) are excluded.
 */
export function externalAttendees(event: GraphEvent): EnrichedAttendee[] {
  return enrichAttendees(event).filter(
    (a) => !a.isInternal && a.type !== "resource"
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function extractDomain(email: string): string {
  return email.split("@")[1] ?? "";
}

function isInternalDomain(domain: string): boolean {
  if (!config.INTERNAL_DOMAIN) return false;
  // Support "acme.com" matching "acme.com" and subdomains like "mail.acme.com"
  return (
    domain === config.INTERNAL_DOMAIN ||
    domain.endsWith(`.${config.INTERNAL_DOMAIN}`)
  );
}

/**
 * Convert an email domain to a human-readable company name.
 *
 * Strips common mail subdomains (mail., email., smtp.), removes the TLD,
 * splits on hyphens/dots, and title-cases each word.
 *
 * Examples:
 *   "acme-corp.com"       → "Acme Corp"
 *   "mail.google.com"     → "Google"
 *   "sequoiacap.com"      → "Sequoiacap"  (single word, not much we can do)
 *   "a16z.com"            → "A16z"
 */
function domainToCompany(domain: string): string {
  if (!domain) return "Unknown";

  // Strip common mail subdomains
  const stripped = domain.replace(
    /^(mail|email|smtp|mx|relay|send)\./i,
    ""
  );

  // Remove TLD (last segment)
  const parts = stripped.split(".");
  const withoutTld = parts.length > 1 ? parts.slice(0, -1).join(".") : stripped;

  // If there's still a dot (e.g. "mail.google" → already stripped above,
  // but "corporate.acme" might remain), keep only the last meaningful part
  const core =
    withoutTld.includes(".")
      ? withoutTld.split(".").pop() ?? withoutTld
      : withoutTld;

  // Split on hyphens and title-case
  return core
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
