import { config } from "../config";

// Google Maps Geocoding API location_type enum — most to least precise
export type LocationType =
  | "ROOFTOP"             // Precise street address
  | "RANGE_INTERPOLATED"  // Interpolated between two points — acceptable
  | "GEOMETRIC_CENTER"    // Center of a region/area — flag
  | "APPROXIMATE";        // Approximate match — flag

export type LocationTrust = "VERIFIED" | "UNVERIFIED";

export interface LocationResult {
  original: string;
  canonical: string | null;  // null if geocode failed or API absent
  trust: LocationTrust;
  locationType: LocationType | null;
  lat: number | null;
  lng: number | null;
  skipReason?: "no_api_key" | "looks_like_url" | "empty" | "geocode_failed" | "no_results";
}

interface GeocodingResponse {
  status: string;
  results: Array<{
    formatted_address: string;
    geometry: {
      location: { lat: number; lng: number };
      location_type: LocationType;
    };
  }>;
  error_message?: string;
}

/**
 * Verify a location string using Google Maps Geocoding API.
 *
 * Trust logic:
 *   ROOFTOP              → VERIFIED  (precise street address match)
 *   RANGE_INTERPOLATED   → VERIFIED  (acceptable — interpolated between two rooftops)
 *   GEOMETRIC_CENTER     → UNVERIFIED (center of a named area, not a specific address)
 *   APPROXIMATE          → UNVERIFIED (vague match)
 *
 * Graceful degradation: if GOOGLE_MAPS_API_KEY is absent, returns UNVERIFIED
 * with skipReason "no_api_key" — the app continues without location verification.
 */
export async function enrichLocation(
  locationDisplay: string
): Promise<LocationResult> {
  const original = locationDisplay.trim();

  if (!original) {
    return unverified(original, "empty");
  }

  // Virtual meeting URLs in the location field are handled by link-extractor,
  // not geocoded.
  if (/^https?:\/\//i.test(original)) {
    return unverified(original, "looks_like_url");
  }

  if (!config.GOOGLE_MAPS_API_KEY) {
    return unverified(original, "no_api_key");
  }

  const url =
    `https://maps.googleapis.com/maps/api/geocode/json` +
    `?address=${encodeURIComponent(original)}` +
    `&key=${config.GOOGLE_MAPS_API_KEY}`;

  let data: GeocodingResponse;
  try {
    const res = await fetch(url);
    data = (await res.json()) as GeocodingResponse;
  } catch {
    return unverified(original, "geocode_failed");
  }

  if (data.status !== "OK" || data.results.length === 0) {
    return unverified(original, "no_results");
  }

  const result = data.results[0]!;
  const locationType = result.geometry.location_type;
  const trust = isTrusted(locationType) ? "VERIFIED" : "UNVERIFIED";

  return {
    original,
    canonical: result.formatted_address,
    trust,
    locationType,
    lat: result.geometry.location.lat,
    lng: result.geometry.location.lng,
  };
}

function isTrusted(locationType: LocationType): boolean {
  return locationType === "ROOFTOP" || locationType === "RANGE_INTERPOLATED";
}

function unverified(
  original: string,
  skipReason: LocationResult["skipReason"]
): LocationResult {
  return {
    original,
    canonical: null,
    trust: "UNVERIFIED",
    locationType: null,
    lat: null,
    lng: null,
    skipReason,
  };
}
