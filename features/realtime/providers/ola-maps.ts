import { sanitizeUntrustedText } from "@/features/context/utils/security";
import { PROVIDER_POLICIES } from "@/features/tools/utils/provider-policy";
import { PINNED_HTTP_NO_CONTENT } from "@/features/search/utils/web-search";
import { buildRealtimeCacheKey, withRealtimeCache } from "../cache";
import { executeGuardedProviderBodylessJson, executeGuardedProviderGetJson, executeGuardedProviderPostJson, executeGuardedProviderWriteJson } from "../http";
import {
  RealtimeProviderError,
  type NormalizedRealtimeResult,
  type RealtimeProviderRequest,
} from "../types";

export const OLA_MAPS_HOST = "api.olamaps.io";
const PLACE_ID_RE = /^[A-Za-z0-9:_-]{3,160}$/;
const MAX_MATRIX_PAIRS = 50;
const MAX_ROUTE_POLYLINE_LENGTH = 100_000;
const MAX_ROUTE_POINTS = 20_000;

type OlaDirectionsStepResponse = {
  instructions?: string;
  distance?: number;
  duration?: number;
  maneuver?: string;
  start_location?: { lat?: number; lng?: number };
  end_location?: { lat?: number; lng?: number };
};

type OlaDirectionsLegResponse = {
  distance?: number;
  duration?: number;
  steps?: OlaDirectionsStepResponse[];
};

type OlaDirectionsRouteResponse = {
  summary?: string;
  overview_polyline?: string | { points?: string };
  legs?: OlaDirectionsLegResponse[];
};

export function getOlaMapsHeaders(): Record<string, string> {
  // Resolve the application origin. In development we fall back to localhost.
  // In production the environment variable NEXT_PUBLIC_APP_URL must be set and be a valid URL.
  const rawOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!rawOrigin) {
    if (process.env.NODE_ENV !== "production") {
      // Development fallback
      const devOrigin = "http://localhost:3000";
      return { Origin: devOrigin, Referer: `${devOrigin}/` };
    }
    // Production missing configuration – throw a clear auth error.
    throw new RealtimeProviderError(
      "AUTH_CONFIG_ERROR",
      "ola-maps",
      "NEXT_PUBLIC_APP_URL is not configured for production",
      { transient: false }
    );
  }
  let origin: string;
  try {
    const url = new URL(rawOrigin);
    origin = url.origin.replace(/\/+$/, "");
  } catch {
    throw new RealtimeProviderError(
      "AUTH_CONFIG_ERROR",
      "ola-maps",
      "NEXT_PUBLIC_APP_URL is not a valid URL",
      { transient: false }
    );
  }
  return { Origin: origin, Referer: `${origin}/` };
}

export function getOlaMapsProjectId(): string {
  const projectId = process.env.OLA_MAPS_PROJECT_ID?.trim();
  if (!projectId) {
    throw new RealtimeProviderError(
      "AUTH_CONFIG_ERROR",
      "ola-maps",
      "OLA_MAPS_PROJECT_ID is not configured",
      { transient: false }
    );
  }
  return projectId;
}

export function getOlaMapsApiKey(): string {
  const key = process.env.OLA_MAPS_API_KEY?.trim();
  if (!key) {
    throw new RealtimeProviderError(
      "AUTH_CONFIG_ERROR",
      "ola-maps",
      "OLA_MAPS_API_KEY is not configured",
      { transient: false }
    );
  }
  return key;
}

function validateLatLng(lat: number, lng: number): void {
  if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Invalid latitude (-90 to 90)", {
      transient: false,
    });
  }
  if (typeof lng !== "number" || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Invalid longitude (-180 to 180)", {
      transient: false,
    });
  }
}

function normalizeCoordinates(
  latitude: unknown,
  longitude: unknown
): { latitude: number; longitude: number } | null {
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }
  return { latitude, longitude };
}

/**
 * Ola Maps omits `name` on nearby-search and text-search predictions for many
 * POIs (all metro stations, for example) while still returning the full
 * formatted address. Rendering those as "Unknown" shipped unusable results, so
 * fall back to the first address segment, which carries the POI name.
 */
function deriveOlaPlaceName(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const cleaned = sanitizeUntrustedText(candidate).trim();
    if (cleaned && cleaned.toLowerCase() !== "unknown") return cleaned;
  }
  return "Unknown";
}

function firstAddressSegment(address: unknown): string {
  if (typeof address !== "string") return "";
  return address.split(",")[0]?.trim() ?? "";
}

function decodeRoutePolyline(
  value: OlaDirectionsRouteResponse["overview_polyline"]
): Array<[number, number]> | null {
  const encoded =
    typeof value === "string"
      ? value
      : typeof value === "object" && value !== null
        ? value.points
        : undefined;
  if (
    typeof encoded !== "string" ||
    encoded.length === 0 ||
    encoded.length > MAX_ROUTE_POLYLINE_LENGTH
  ) {
    return null;
  }

  let index = 0;
  let latitude = 0;
  let longitude = 0;
  const coordinates: Array<[number, number]> = [];

  const readDelta = (): number | null => {
    let result = 0;
    let shift = 0;

    while (true) {
      if (index >= encoded.length || shift > 30) return null;
      const byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) return null;

      result += (byte & 0x1f) * 2 ** shift;
      shift += 5;
      if (byte < 0x20) break;
    }

    const delta = result % 2 === 1 ? -(result + 1) / 2 : result / 2;
    return Number.isSafeInteger(delta) ? delta : null;
  };

  while (index < encoded.length) {
    if (coordinates.length >= MAX_ROUTE_POINTS) return null;
    const latitudeDelta = readDelta();
    const longitudeDelta = readDelta();
    if (latitudeDelta === null || longitudeDelta === null) return null;

    latitude += latitudeDelta;
    longitude += longitudeDelta;
    const coordinate = normalizeCoordinates(latitude / 1e5, longitude / 1e5);
    if (!coordinate) return null;
    coordinates.push([coordinate.longitude, coordinate.latitude]);
  }

  return coordinates.length >= 2 ? coordinates : null;
}

function getStepRouteCoordinates(
  legs: OlaDirectionsLegResponse[] = []
): Array<[number, number]> {
  const coordinates: Array<[number, number]> = [];

  for (const leg of legs) {
    for (const step of leg.steps ?? []) {
      const start = normalizeCoordinates(
        step.start_location?.lat,
        step.start_location?.lng
      );
      const end = normalizeCoordinates(
        step.end_location?.lat,
        step.end_location?.lng
      );
      if (!start || !end) continue;

      const startCoordinate: [number, number] = [
        start.longitude,
        start.latitude,
      ];
      const endCoordinate: [number, number] = [end.longitude, end.latitude];
      const lastCoordinate = coordinates[coordinates.length - 1];
      if (
        !lastCoordinate ||
        lastCoordinate[0] !== startCoordinate[0] ||
        lastCoordinate[1] !== startCoordinate[1]
      ) {
        coordinates.push(startCoordinate);
      }
      if (
        coordinates.length < 2 ||
        coordinates[coordinates.length - 1][0] !== endCoordinate[0] ||
        coordinates[coordinates.length - 1][1] !== endCoordinate[1]
      ) {
        coordinates.push(endCoordinate);
      }
    }
  }

  return coordinates;
}

export interface OlaPlaceItem {
  placeId: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  types: string[];
  /** Straight-line distance from the search origin; nearby search only. */
  distanceMeters?: number | null;
}

export async function olaPlacesTextSearch(
  input: {
    query: string;
    latitude?: number;
    longitude?: number;
    radiusMeters?: number;
    maxResults?: number;
    forceLive?: boolean;
  },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ query: string; places: OlaPlaceItem[] }>> {
  const apiKey = getOlaMapsApiKey();
  const query = typeof input.query === "string" ? input.query.trim().slice(0, 200) : "";
  if (!query) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Place search query is required", {
      transient: false,
    });
  }
  if (input.latitude !== undefined || input.longitude !== undefined) {
    validateLatLng(input.latitude ?? NaN, input.longitude ?? NaN);
  }
  const maxResults = Math.min(10, Math.max(1, Math.floor(input.maxResults ?? 5)));
  const cacheKey = buildRealtimeCacheKey("ola-maps", "text_search", "public", {
    query: query.toLowerCase(),
    lat: input.latitude,
    lng: input.longitude,
    radiusMeters: input.radiusMeters,
    maxResults,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache(cacheKey, 600, async (signal) => {
    const params = new URLSearchParams({ input: query, api_key: apiKey });
    if (input.latitude !== undefined && input.longitude !== undefined) {
      params.set("location", `${input.latitude},${input.longitude}`);
    }
    if (input.radiusMeters !== undefined) {
      params.set("radius", String(Math.min(50_000, Math.max(100, Math.floor(input.radiusMeters)))));
    }
    const raw = await executeGuardedProviderGetJson<{
      status?: string;
      error_message?: string;
      info_messages?: string[];
      predictions?: Array<Record<string, unknown>>;
      results?: Array<Record<string, unknown>>;
    }>({
      policy: PROVIDER_POLICIES["ola-maps"],
      operation: "text_search",
      url: `https://${OLA_MAPS_HOST}/places/v1/textsearch?${params.toString()}`,
      allowedHostnames: [OLA_MAPS_HOST],
      headers: getOlaMapsHeaders(),
      ctx: { ...ctx, signal },
    });
    const status = String(raw?.status ?? "").toLowerCase();
    const errorMessage = typeof raw?.error_message === "string" ? raw.error_message.trim() : "";
    if (errorMessage || (status && status !== "ok" && status !== "zero_results" && status !== "success")) {
      throw new RealtimeProviderError(
        "PROVIDER_UNAVAILABLE",
        "ola-maps",
        errorMessage || `Ola Maps text search returned status: ${raw?.status ?? "unknown"}`,
        { transient: true }
      );
    }
    const rawResults =
      Array.isArray(raw?.results) && raw.results.length > 0
        ? raw.results
        : Array.isArray(raw?.predictions)
          ? raw.predictions
          : [];
    const list = rawResults.slice(0, maxResults);
    const textPlaces: OlaPlaceItem[] = list.map((p) => {
      const geo = p.geometry as { location?: { lat?: number; lng?: number } } | undefined;
      const sf = p.structured_formatting as { main_text?: string } | undefined;
      const coordinates = normalizeCoordinates(
        geo?.location?.lat,
        geo?.location?.lng
      );
      const address = String(p.formatted_address ?? p.description ?? "");
      return {
        placeId: sanitizeUntrustedText(String(p.place_id ?? "")),
        name: deriveOlaPlaceName(p.name, sf?.main_text, firstAddressSegment(address)),
        address: sanitizeUntrustedText(address),
        latitude: coordinates?.latitude ?? null,
        longitude: coordinates?.longitude ?? null,
        types: Array.isArray(p.types) ? p.types.map((t) => sanitizeUntrustedText(String(t))) : [],
      };
    });
    const infoMessages = Array.isArray(raw?.info_messages)
      ? raw.info_messages.map((m) => sanitizeUntrustedText(String(m))).filter(Boolean)
      : [];

    // Fallback: if text search returned zero results but coordinates are available,
    // try nearby search with the query as the search type/keyword.
    if (textPlaces.length === 0 && input.latitude !== undefined && input.longitude !== undefined) {
      const nbParams = new URLSearchParams({
        layers: "venue",
        location: `${input.latitude},${input.longitude}`,
        radius: String(Math.min(50_000, Math.max(500, Math.floor(input.radiusMeters ?? 2000)))),
        keyword: query.slice(0, 80),
        api_key: apiKey,
      });
      const nbRaw = await executeGuardedProviderGetJson<{
        status?: string;
        predictions?: Array<Record<string, unknown>>;
      }>({
        policy: PROVIDER_POLICIES["ola-maps"],
        operation: "nearby_search_fallback",
        url: `https://${OLA_MAPS_HOST}/places/v1/nearbysearch?${nbParams.toString()}`,
        allowedHostnames: [OLA_MAPS_HOST],
        headers: getOlaMapsHeaders(),
        ctx: { ...ctx, signal },
      });
      const nbStatus = String(nbRaw?.status ?? "").toLowerCase();
      if (nbStatus === "ok" || nbStatus === "success") {
        const nbList = (nbRaw?.predictions ?? []).slice(0, maxResults);
        const nbPlaces: OlaPlaceItem[] = nbList.map((p) => {
          const geo = p.geometry as { location?: { lat?: number; lng?: number } } | undefined;
          const coordinates = normalizeCoordinates(
            geo?.location?.lat,
            geo?.location?.lng
          );
          const nbAddress = String(p.formatted_address ?? p.description ?? "");
          return {
            placeId: sanitizeUntrustedText(String(p.place_id ?? "")),
            name: deriveOlaPlaceName(p.name, firstAddressSegment(nbAddress)),
            address: sanitizeUntrustedText(nbAddress),
            latitude: coordinates?.latitude ?? null,
            longitude: coordinates?.longitude ?? null,
            types: Array.isArray(p.types) ? p.types.map((t) => sanitizeUntrustedText(String(t))) : [],
          };
        });
        if (nbPlaces.length > 0) {
          return { query, places: nbPlaces, infoMessages: [] };
        }
      }
    }

    return { query, places: textPlaces, infoMessages };
  }, { forceRefresh: input.forceLive, signal: ctx.signal, providerId: "ola-maps" });

  const warnings: string[] = [];
  if (value.places.length === 0) {
    warnings.push(
      value.infoMessages.length > 0
        ? value.infoMessages.join("; ")
        : "No matching places returned by Ola Maps text search."
    );
  }

  return {
    provider: "ola-maps",
    operation: "text_search",
    data: { query: value.query, places: value.places },
    source: { name: "Ola Maps Places API", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "live",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings,
  };
}

export async function olaPlacesNearbySearch(
  input: {
    latitude: number;
    longitude: number;
    radiusMeters?: number;
    types?: string;
    keyword?: string;
    maxResults?: number;
    forceLive?: boolean;
  },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ places: OlaPlaceItem[] }>> {
  const apiKey = getOlaMapsApiKey();
  validateLatLng(input.latitude, input.longitude);
  const maxResults = Math.min(10, Math.max(1, Math.floor(input.maxResults ?? 5)));
  const radius = Math.min(50_000, Math.max(100, Math.floor(input.radiusMeters ?? 2000)));
  const cacheKey = buildRealtimeCacheKey("ola-maps", "nearby_search", "public", {
    lat: input.latitude,
    lng: input.longitude,
    radius,
    types: input.types ?? "",
    keyword: (input.keyword ?? "").toLowerCase(),
    maxResults,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache(cacheKey, 600, async (signal) => {
    const params = new URLSearchParams({
      layers: "venue",
      location: `${input.latitude},${input.longitude}`,
      radius: String(radius),
      api_key: apiKey,
    });
    if (input.types) params.set("types", input.types.slice(0, 80));
    if (input.keyword) params.set("keyword", input.keyword.slice(0, 80));

    const raw = await executeGuardedProviderGetJson<{
      status?: string;
      error_message?: string;
      predictions?: Array<Record<string, unknown>>;
    }>({
      policy: PROVIDER_POLICIES["ola-maps"],
      operation: "nearby_search",
      url: `https://${OLA_MAPS_HOST}/places/v1/nearbysearch?${params.toString()}`,
      allowedHostnames: [OLA_MAPS_HOST],
      headers: getOlaMapsHeaders(),
      ctx: { ...ctx, signal },
    });
    const status = String(raw?.status ?? "").toLowerCase();
    const errorMessage = typeof raw?.error_message === "string" ? raw.error_message.trim() : "";
    if (errorMessage || (status && status !== "ok" && status !== "zero_results" && status !== "success")) {
      throw new RealtimeProviderError(
        "PROVIDER_UNAVAILABLE",
        "ola-maps",
        errorMessage || `Ola Maps nearby search returned status: ${raw?.status ?? "unknown"}`,
        { transient: true }
      );
    }
    const list = raw?.predictions ?? [];
    const places: OlaPlaceItem[] = list.map((p) => {
      const geo = p.geometry as { location?: { lat?: number; lng?: number } } | undefined;
      const coordinates = normalizeCoordinates(
        geo?.location?.lat,
        geo?.location?.lng
      );
      const nearbyAddress = String(p.formatted_address ?? p.description ?? "");
      // Ola's nearby search answers from its autocomplete index: results carry
      // `distance_meters` but no `geometry`, so coordinates are absent. Keep
      // the distance — dropping it left every result with nothing locational.
      const nearbyDistance =
        typeof p.distance_meters === "number" && Number.isFinite(p.distance_meters)
          ? p.distance_meters
          : null;
      const structured = p.structured_formatting as { main_text?: unknown } | undefined;
      return {
        placeId: sanitizeUntrustedText(String(p.place_id ?? "")),
        name: deriveOlaPlaceName(
          [p.name, structured?.main_text]
            .map((v) => (typeof v === "string" ? v.trim() : ""))
            .find((v) => v.length > 0) || undefined,
          firstAddressSegment(nearbyAddress)
        ),
        address: sanitizeUntrustedText(nearbyAddress),
        latitude: coordinates?.latitude ?? null,
        longitude: coordinates?.longitude ?? null,
        types: Array.isArray(p.types) ? p.types.map((t) => sanitizeUntrustedText(String(t))) : [],
        distanceMeters: nearbyDistance,
      };
    });
    // "Nearby" must mean nearest first. Ola returns its index order, which is
    // not distance-sorted; sort before truncating so the closest results win.
    places.sort(
      (a, b) =>
        (a.distanceMeters ?? Number.POSITIVE_INFINITY) -
        (b.distanceMeters ?? Number.POSITIVE_INFINITY)
    );
    return { places: places.slice(0, maxResults) };
  }, { forceRefresh: input.forceLive, signal: ctx.signal, providerId: "ola-maps" });

  const warnings: string[] = [];
  if (value.places.length === 0) {
    warnings.push("No nearby places returned by Ola Maps for those coordinates.");
  }
  return {
    provider: "ola-maps",
    operation: "nearby_search",
    data: { places: value.places },
    source: { name: "Ola Maps Nearby Search", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "live",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings,
  };
}

export async function olaPlacesAutocomplete(
  input: { query: string; latitude?: number; longitude?: number },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ query: string; suggestions: Array<{ placeId: string; description: string }> }>> {
  const apiKey = getOlaMapsApiKey();
  const query = typeof input.query === "string" ? input.query.trim().slice(0, 120) : "";
  if (!query) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Autocomplete query is required", {
      transient: false,
    });
  }
  const params = new URLSearchParams({ input: query, api_key: apiKey });
  if (input.latitude !== undefined && input.longitude !== undefined) {
    validateLatLng(input.latitude, input.longitude);
    params.set("location", `${input.latitude},${input.longitude}`);
  }
  const raw = await executeGuardedProviderGetJson<{
    predictions?: Array<{ place_id?: string; description?: string }>;
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "autocomplete",
    url: `https://${OLA_MAPS_HOST}/places/v1/autocomplete?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  const suggestions = (raw?.predictions ?? []).slice(0, 8).map((p) => ({
    placeId: sanitizeUntrustedText(String(p.place_id ?? "")),
    description: sanitizeUntrustedText(String(p.description ?? "")),
  }));
  return {
    provider: "ola-maps",
    operation: "autocomplete",
    data: { query, suggestions },
    source: { name: "Ola Maps Autocomplete", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaPlaceDetails(
  placeId: string,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<OlaPlaceItem>> {
  return fetchOlaPlaceDetails(placeId, ctx, false);
}

async function fetchOlaPlaceDetails(
  placeId: string,
  ctx: RealtimeProviderRequest,
  advanced: boolean
): Promise<NormalizedRealtimeResult<OlaPlaceItem>> {
  const apiKey = getOlaMapsApiKey();
  const cleanId = typeof placeId === "string" ? placeId.trim() : "";
  if (!PLACE_ID_RE.test(cleanId)) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Invalid Ola Place ID", {
      transient: false,
    });
  }
  const params = new URLSearchParams({ place_id: cleanId, api_key: apiKey });
  const operation = advanced ? "advanced_place_details" : "place_details";
  const raw = await executeGuardedProviderGetJson<{ result?: Record<string, unknown> }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation,
    url: `https://${OLA_MAPS_HOST}/places/v1/details${advanced ? "/advanced" : ""}?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  if (advanced && (!raw?.result || typeof raw.result !== "object" || Array.isArray(raw.result))) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps advanced details returned an unrecognized response");
  }
  const r = raw?.result ?? {};
  const geo = r.geometry as { location?: { lat?: number; lng?: number } } | undefined;
  const coordinates = normalizeCoordinates(
    geo?.location?.lat,
    geo?.location?.lng
  );
  return {
    provider: "ola-maps",
    operation,
    data: {
      placeId: cleanId,
      name: deriveOlaPlaceName(r.name, firstAddressSegment(r.formatted_address)),
      address: sanitizeUntrustedText(String(r.formatted_address ?? "")),
      latitude: coordinates?.latitude ?? null,
      longitude: coordinates?.longitude ?? null,
      types: Array.isArray(r.types) ? r.types.map((t) => sanitizeUntrustedText(String(t))) : [],
    },
    source: { name: "Ola Maps Place Details", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaGeocode(
  address: string,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ formattedAddress: string; latitude: number; longitude: number }>> {
  const apiKey = getOlaMapsApiKey();
  const clean = typeof address === "string" ? address.trim().slice(0, 200) : "";
  if (!clean) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Address query is required", {
      transient: false,
    });
  }
  const params = new URLSearchParams({ address: clean, api_key: apiKey });
  const raw = await executeGuardedProviderGetJson<{
    geocodingResults?: Array<{ formatted_address?: string; geometry?: { location?: { lat?: number; lng?: number } } }>;
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "geocode",
    url: `https://${OLA_MAPS_HOST}/places/v1/geocode?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  const first = raw?.geocodingResults?.[0];
  const lat = first?.geometry?.location?.lat;
  const lng = first?.geometry?.location?.lng;
  const coordinates = normalizeCoordinates(lat, lng);
  if (!coordinates) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "No geocoding match found");
  }

  const formattedAddress = sanitizeUntrustedText(String(first?.formatted_address ?? clean));
  const queryTokens = clean
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((token) => token.length >= 4);
  const addressTokens = formattedAddress
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ");
  const primaryQueryPart = clean
    .split(",")[0]
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const primaryQueryTokens = (primaryQueryPart ?? "")
    .split(" ")
    .filter((token) => token.length >= 3);
  const genericTokens = new Set([
    "new",
    "delhi",
    "india",
    "road",
    "street",
    "district",
    "city",
    "state",
  ]);
  const specificPrimaryTokens = primaryQueryTokens.filter(
    (token) => !genericTokens.has(token)
  );
  const hasStrongQueryMatch =
    specificPrimaryTokens.length === 0 ||
    specificPrimaryTokens.some((token) => addressTokens.includes(token));

  if (!hasStrongQueryMatch) {
    const fallbackQuery = primaryQueryPart || clean;
    const autocompleteParams = new URLSearchParams({ input: fallbackQuery, api_key: apiKey });
    const autocomplete = await executeGuardedProviderGetJson<{
      predictions?: Array<{ place_id?: string; description?: string }>;
    }>({
      policy: PROVIDER_POLICIES["ola-maps"],
      operation: "geocode_autocomplete_fallback",
      url: `https://${OLA_MAPS_HOST}/places/v1/autocomplete?${autocompleteParams.toString()}`,
      allowedHostnames: [OLA_MAPS_HOST],
      headers: getOlaMapsHeaders(),
      ctx,
    });

    const queryLower = clean.toLowerCase();
    const ranked = (autocomplete.predictions ?? [])
      .map((prediction) => {
        const description = String(prediction.description ?? "").toLowerCase();
        const placeId = String(prediction.place_id ?? "");
        const exactPhrase = queryLower.length >= 3 && description.includes(queryLower) ? 100 : 0;
        const matchedTokens = queryTokens.filter((token) => description.includes(token)).length;
        return { placeId, description, score: exactPhrase + matchedTokens };
      })
      .filter((prediction) => prediction.placeId && prediction.score > 0)
      .sort((a, b) =>
        b.score - a.score ||
        a.description.length - b.description.length
      );

    const candidate = ranked[0];
    if (candidate) {
      const detailsParams = new URLSearchParams({ place_id: candidate.placeId, api_key: apiKey });
      const details = await executeGuardedProviderGetJson<{ result?: Record<string, unknown> }>({
        policy: PROVIDER_POLICIES["ola-maps"],
        operation: "geocode_place_details_fallback",
        url: `https://${OLA_MAPS_HOST}/places/v1/details?${detailsParams.toString()}`,
        allowedHostnames: [OLA_MAPS_HOST],
        headers: getOlaMapsHeaders(),
        ctx,
      });
      const detailsGeometry = (details.result?.geometry as
        | { location?: { lat?: number; lng?: number } }
        | undefined)?.location;
      const detailCoordinates = normalizeCoordinates(
        detailsGeometry?.lat,
        detailsGeometry?.lng
      );
      if (detailCoordinates) {
        return {
          provider: "ola-maps",
          operation: "geocode",
          data: {
            formattedAddress: sanitizeUntrustedText(
              String(details.result?.formatted_address ?? candidate.description)
            ),
            latitude: detailCoordinates.latitude,
            longitude: detailCoordinates.longitude,
          },
          source: { name: "Ola Maps Geocoding", url: "https://maps.olakrutrim.com/docs" },
          retrievedAt: new Date().toISOString(),
          freshness: "reference",
          cacheStatus: "BYPASS",
          warnings: [],
        };
      }
    }
  }

  return {
    provider: "ola-maps",
    operation: "geocode",
    data: {
      formattedAddress,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
    },
    source: { name: "Ola Maps Geocoding", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "reference",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaReverseGeocode(
  latitude: number,
  longitude: number,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ formattedAddress: string; latitude: number; longitude: number }>> {
  const apiKey = getOlaMapsApiKey();
  validateLatLng(latitude, longitude);
  const params = new URLSearchParams({ latlng: `${latitude},${longitude}`, api_key: apiKey });
  const raw = await executeGuardedProviderGetJson<{
    results?: Array<{ formatted_address?: string }>;
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "reverse_geocode",
    url: `https://${OLA_MAPS_HOST}/places/v1/reverse-geocode?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  const first = raw?.results?.[0];
  if (!first?.formatted_address) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "No reverse geocoding match found");
  }
  return {
    provider: "ola-maps",
    operation: "reverse_geocode",
    data: {
      formattedAddress: sanitizeUntrustedText(first.formatted_address),
      latitude,
      longitude,
    },
    source: { name: "Ola Maps Reverse Geocoding", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "reference",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaDirections(
  input: {
    originLat: number;
    originLng: number;
    destLat: number;
    destLng: number;
    mode?: string;
    waypoints?: Array<{ latitude: number; longitude: number }>;
  },
  ctx: RealtimeProviderRequest
): Promise<
  NormalizedRealtimeResult<{
    distanceMeters: number;
    durationSeconds: number;
    mode: string;
    routeCoordinates: Array<[number, number]>;
    geometryQuality: "full" | "approximate";
    steps: Array<{
      instruction: string;
      distanceMeters: number | null;
      durationSeconds: number | null;
      maneuver: string;
      start: [number, number];
      end: [number, number];
    }>;
    alternatives: Array<{
      distanceMeters: number | null;
      durationSeconds: number | null;
      summary: string;
      routeCoordinates: Array<[number, number]>;
    }>;
  }>
> {
  const apiKey = getOlaMapsApiKey();
  validateLatLng(input.originLat, input.originLng);
  validateLatLng(input.destLat, input.destLng);
  const waypoints = input.waypoints ?? [];
  if (!Array.isArray(waypoints) || waypoints.length > 25) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "ola-maps",
      "Directions accept at most 25 waypoints",
      { transient: false }
    );
  }
  for (const waypoint of waypoints) {
    if (!waypoint || typeof waypoint !== "object") {
      throw new RealtimeProviderError(
        "INVALID_INPUT",
        "ola-maps",
        "Each waypoint must contain latitude and longitude",
        { transient: false }
      );
    }
    validateLatLng(waypoint.latitude, waypoint.longitude);
  }
  const mode = input.mode ?? "driving";
  if (
    mode !== "driving" &&
    mode !== "walking" &&
    mode !== "bike" &&
    mode !== "auto"
  ) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "ola-maps",
      "Unsupported travel mode",
      { transient: false }
    );
  }
  const params = new URLSearchParams({
    origin: `${input.originLat},${input.originLng}`,
    destination: `${input.destLat},${input.destLng}`,
    mode,
    alternatives: "true",
    steps: "true",
    overview: "full",
    api_key: apiKey,
  });
  if (waypoints.length > 0) {
    params.set(
      "waypoints",
      waypoints.map((waypoint) => `${waypoint.latitude},${waypoint.longitude}`).join("|")
    );
  }
  const raw = await executeGuardedProviderPostJson<{
    routes?: OlaDirectionsRouteResponse[];
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "directions",
    url: `https://${OLA_MAPS_HOST}/routing/v1/directions?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    body: {},
    headers: getOlaMapsHeaders(),
    ctx,
  });
  const routes = raw?.routes ?? [];
  const routeLegs = routes[0]?.legs ?? [];
  if (routeLegs.length === 0) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "No route found");
  }
  const legDistances = routeLegs.map((routeLeg) => routeLeg.distance);
  const legDurations = routeLegs.map((routeLeg) => routeLeg.duration);
  if (
    legDistances.some(
      (distance) =>
        typeof distance !== "number" || !Number.isFinite(distance) || distance < 0
    ) ||
    legDurations.some(
      (duration) =>
        typeof duration !== "number" || !Number.isFinite(duration) || duration < 0
    )
  ) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "No route found");
  }
  const distanceMeters = (legDistances as number[]).reduce(
    (sum, distance) => sum + distance,
    0
  );
  const durationSeconds = (legDurations as number[]).reduce(
    (sum, duration) => sum + duration,
    0
  );

  const steps = routeLegs.flatMap((routeLeg) => routeLeg.steps ?? [])
    .map((step) => {
      const start = normalizeCoordinates(
        step.start_location?.lat,
        step.start_location?.lng
      );
      const end = normalizeCoordinates(
        step.end_location?.lat,
        step.end_location?.lng
      );
      if (!start || !end) {
        return null;
      }
      return {
        instruction: sanitizeUntrustedText(String(step.instructions ?? "")),
        distanceMeters:
          typeof step.distance === "number" &&
          Number.isFinite(step.distance) &&
          step.distance >= 0
            ? step.distance
            : null,
        durationSeconds:
          typeof step.duration === "number" &&
          Number.isFinite(step.duration) &&
          step.duration >= 0
            ? step.duration
            : null,
        maneuver: sanitizeUntrustedText(String(step.maneuver ?? "")),
        start: [start.longitude, start.latitude] as [number, number],
        end: [end.longitude, end.latitude] as [number, number],
      };
    })
    .filter(
      (
        step
      ): step is {
        instruction: string;
        distanceMeters: number | null;
        durationSeconds: number | null;
        maneuver: string;
        start: [number, number];
        end: [number, number];
      } => step !== null
    );

  const fullRouteCoordinates = decodeRoutePolyline(routes[0]?.overview_polyline);
  const routeCoordinates =
    fullRouteCoordinates ?? getStepRouteCoordinates(routeLegs);
  if (routeCoordinates.length < 2) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "ola-maps",
      "The maps provider returned route metrics without usable route geometry"
    );
  }

  const alternatives = routes.slice(1).map((route, index) => {
    const routeLegs = route.legs ?? [];
    const distances = routeLegs
      .map((routeLeg) => routeLeg.distance)
      .filter(
        (distance): distance is number =>
          typeof distance === "number" &&
          Number.isFinite(distance) &&
          distance >= 0
      );
    const durations = routeLegs
      .map((routeLeg) => routeLeg.duration)
      .filter(
        (duration): duration is number =>
          typeof duration === "number" &&
          Number.isFinite(duration) &&
          duration >= 0
      );
    const distanceMeters =
      routeLegs.length > 0 && distances.length === routeLegs.length
        ? distances.reduce((sum, distance) => sum + distance, 0)
        : null;
    const durationSeconds =
      routeLegs.length > 0 && durations.length === routeLegs.length
        ? durations.reduce((sum, duration) => sum + duration, 0)
        : null;
    return {
      distanceMeters,
      durationSeconds,
      summary: sanitizeUntrustedText(String(route.summary ?? `Suggested Route ${index + 2}`)),
      routeCoordinates:
        decodeRoutePolyline(route.overview_polyline) ??
        getStepRouteCoordinates(routeLegs),
    };
  });

  const geometryQuality = fullRouteCoordinates ? "full" : "approximate";
  return {
    provider: "ola-maps",
    operation: "directions",
    data: {
      distanceMeters,
      durationSeconds,
      mode,
      routeCoordinates,
      geometryQuality,
      steps,
      alternatives,
    },
    source: { name: "Ola Maps Routing", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings:
      geometryQuality === "approximate"
        ? [
            "Ola Maps did not return full route geometry; the displayed line connects maneuver endpoints and is approximate.",
          ]
        : [],
  };
}

export async function olaDistanceMatrix(
  input: { origins: string[]; destinations: string[]; mode?: "driving" | "walking" },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ pairsCount: number; rows: unknown[] }>> {
  const apiKey = getOlaMapsApiKey();
  const origins = (input.origins ?? []).map((o) => String(o).trim()).filter(Boolean);
  const destinations = (input.destinations ?? []).map((d) => String(d).trim()).filter(Boolean);
  if (origins.length === 0 || destinations.length === 0) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Origins and destinations are required", {
      transient: false,
    });
  }
  if (origins.length * destinations.length > MAX_MATRIX_PAIRS) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "ola-maps",
      `Distance matrix exceeds maximum ${MAX_MATRIX_PAIRS} origin-destination pairs`,
      { transient: false }
    );
  }
  const params = new URLSearchParams({
    origins: origins.join("|"),
    destinations: destinations.join("|"),
    mode: input.mode ?? "driving",
    api_key: apiKey,
  });
  const raw = await executeGuardedProviderGetJson<{
    rows?: Array<{
      elements?: Array<{
        status?: string;
        distance?: number | { value?: number };
        duration?: number | { value?: number };
      }>;
    }>;
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "distance_matrix",
    url: `https://${OLA_MAPS_HOST}/routing/v1/distanceMatrix?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  if (!Array.isArray(raw?.rows) || raw.rows.length !== origins.length) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps returned an unexpected number of matrix rows");
  }
  const normalizedRows = raw.rows.map((row, originIndex) => {
    if (!Array.isArray(row?.elements) || row.elements.length !== destinations.length) {
      throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps returned an unexpected number of matrix columns");
    }
    const elements = row.elements.map((el, destinationIndex) => {
      if (!el || typeof el !== "object" || Array.isArray(el)) {
        throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps returned an invalid matrix cell");
      }
      const distVal = typeof el?.distance === "number" ? el.distance : el?.distance?.value;
      const durVal = typeof el?.duration === "number" ? el.duration : el?.duration?.value;
      const distanceMeters = typeof distVal === "number" && Number.isFinite(distVal) ? distVal : null;
      const durationSeconds = typeof durVal === "number" && Number.isFinite(durVal) ? durVal : null;
      const rawStatus = typeof el?.status === "string" ? el.status.trim().toUpperCase() : "";
      const status =
        rawStatus || (distanceMeters !== null && durationSeconds !== null ? "OK" : "UNREACHABLE");
      return { destinationIndex, status, distanceMeters, durationSeconds };
    });
    return { originIndex, elements };
  });
  return {
    provider: "ola-maps",
    operation: "distance_matrix",
    data: { pairsCount: origins.length * destinations.length, rows: normalizedRows },
    source: { name: "Ola Maps Distance Matrix", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaElevation(
  latitude: number,
  longitude: number,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ latitude: number; longitude: number; elevationMeters: number | null }>> {
  const apiKey = getOlaMapsApiKey();
  validateLatLng(latitude, longitude);
  const params = new URLSearchParams({ location: `${latitude},${longitude}`, api_key: apiKey });
  const raw = await executeGuardedProviderGetJson<{ results?: Array<{ elevation?: number }> }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "elevation",
    url: `https://${OLA_MAPS_HOST}/places/v1/elevation?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  return {
    provider: "ola-maps",
    operation: "elevation",
    data: {
      latitude,
      longitude,
      elevationMeters: typeof raw?.results?.[0]?.elevation === "number" ? raw.results[0].elevation : null,
    },
    source: { name: "Ola Maps Elevation", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "reference",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaNearestRoads(
  points: Array<{ latitude: number; longitude: number }>,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ results: Array<{ lat: number; lng: number; distanceMeters: number | null }> }>> {
  const apiKey = getOlaMapsApiKey();
  if (!Array.isArray(points) || points.length === 0) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "At least one point is required", { transient: false });
  }
  if (points.length > 100) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Maximum 100 points supported for nearestRoads", {
      transient: false,
    });
  }
  const coords = points.map((p) => {
    validateLatLng(p.latitude, p.longitude);
    return `${p.latitude},${p.longitude}`;
  });
  const params = new URLSearchParams({ points: coords.join("|"), api_key: apiKey });
  const raw = await executeGuardedProviderGetJson<{
    results?: Array<{ lat?: number; lng?: number; distance?: number }>;
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "nearest_roads",
    url: `https://${OLA_MAPS_HOST}/routing/v1/nearestRoads?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  const rawResults = Array.isArray(raw?.results) ? raw.results : [];
  const results = rawResults
    .filter((r) => typeof r.lat === "number" && typeof r.lng === "number")
    .map((r) => ({
      lat: r.lat as number,
      lng: r.lng as number,
      distanceMeters: typeof r.distance === "number" ? r.distance : null,
    }));
  return {
    provider: "ola-maps",
    operation: "nearest_roads",
    data: { results },
    source: { name: "Ola Maps Roads API", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    // Dropping malformed entries silently made a partial answer look complete.
    warnings:
      results.length < points.length
        ? [
            `Ola Maps returned ${results.length} of ${points.length} nearest-road results; missing points are omitted rather than estimated.`,
          ]
        : [],
  };
}

export async function olaSnapToRoad(
  points: Array<{ latitude: number; longitude: number }>,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ snappedPoints: Array<{ lat: number; lng: number; snappedType: string }> }>> {
  const apiKey = getOlaMapsApiKey();
  if (!Array.isArray(points) || points.length < 2) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "At least two points are required for snapToRoad", {
      transient: false,
    });
  }
  if (points.length > 50) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Maximum 50 points supported for snapToRoad", {
      transient: false,
    });
  }
  const coords = points.map((p) => {
    validateLatLng(p.latitude, p.longitude);
    return `${p.latitude},${p.longitude}`;
  });
  const params = new URLSearchParams({ points: coords.join("|"), api_key: apiKey });
  const raw = await executeGuardedProviderGetJson<{
    snapped_points?: Array<{ location?: { lat?: number; lng?: number }; snapped_type?: string }>;
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "snap_to_road",
    url: `https://${OLA_MAPS_HOST}/routing/v1/snapToRoad?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  return {
    provider: "ola-maps",
    operation: "snap_to_road",
    data: {
      snappedPoints: (raw?.snapped_points ?? [])
        .filter((s) => typeof s.location?.lat === "number" && typeof s.location?.lng === "number")
        .map((s) => ({
          lat: s.location!.lat as number,
          lng: s.location!.lng as number,
          snappedType: sanitizeUntrustedText(String(s.snapped_type ?? "Nearest")),
        })),
    },
    source: { name: "Ola Maps Roads API", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaRouteOptimizer(
  locations: Array<{ latitude: number; longitude: number }>,
  ctx: RealtimeProviderRequest
): Promise<
  NormalizedRealtimeResult<{
    distanceMeters: number | null;
    durationSeconds: number | null;
    summary: string;
    waypointOrder: number[] | null;
    legs: Array<{ distanceMeters: number | null; durationSeconds: number | null }>;
    routeCoordinates: Array<[number, number]>;
  }>
> {
  const apiKey = getOlaMapsApiKey();
  if (!Array.isArray(locations) || locations.length < 2) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "At least two locations are required for routeOptimizer", {
      transient: false,
    });
  }
  if (locations.length > 25) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Maximum 25 locations supported for routeOptimizer", {
      transient: false,
    });
  }
  const coords = locations.map((l) => {
    validateLatLng(l.latitude, l.longitude);
    return `${l.latitude},${l.longitude}`;
  });
  const params = new URLSearchParams({ locations: coords.join("|"), api_key: apiKey });
  const raw = await executeGuardedProviderPostJson<{
    routes?: Array<{
      summary?: string;
      waypoint_order?: unknown;
      overview_polyline?: string | { points?: string };
      legs?: Array<{ distance?: number; duration?: number }>;
    }>;
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "route_optimizer",
    url: `https://${OLA_MAPS_HOST}/routing/v1/routeOptimizer?${params.toString()}`,
    body: {},
    headers: getOlaMapsHeaders(),
    allowedHostnames: [OLA_MAPS_HOST],
    ctx,
  });
  const route = raw?.routes?.[0];
  const rawLegs = Array.isArray(route?.legs) ? route.legs : [];
  const legs = rawLegs.map((l) => ({
    distanceMeters: typeof l.distance === "number" && Number.isFinite(l.distance) ? l.distance : null,
    durationSeconds: typeof l.duration === "number" && Number.isFinite(l.duration) ? l.duration : null,
  }));
  const distanceMeters =
    legs.length > 0 ? legs.reduce((s, l) => s + (l.distanceMeters ?? 0), 0) : null;
  const durationSeconds =
    legs.length > 0 ? legs.reduce((s, l) => s + (l.durationSeconds ?? 0), 0) : null;
  const order = route?.waypoint_order;
  const waypointOrder = Array.isArray(order) &&
    order.length === locations.length &&
    new Set(order).size === locations.length &&
    order.every((index: unknown) =>
      typeof index === "number" && Number.isInteger(index) && index >= 0 && index < locations.length
    ) ? order as number[] : null;
  const routeCoordinates = decodeRoutePolyline(route?.overview_polyline) ?? [];
  return {
    provider: "ola-maps",
    operation: "route_optimizer",
    data: {
      distanceMeters,
      durationSeconds,
      summary: sanitizeUntrustedText(String(route?.summary ?? "")),
      waypointOrder,
      legs,
      routeCoordinates,
    },
    source: { name: "Ola Maps Route Optimizer", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: waypointOrder ? [] : ["Ola Maps did not provide a valid optimized stop order."],
  };
}


export type OlaFleetLeg = {
  packageId: string | null;
  distanceMeters: number | null;
  durationSeconds: number | null;
  startAddress: string | null;
  endAddress: string | null;
  start: { latitude: number; longitude: number } | null;
  end: { latitude: number; longitude: number } | null;
  polyline: string | null;
};

export type OlaFleetPlan = {
  strategy: "optimal" | "fair";
  totalDistanceKm: number | null;
  vehicles: Array<{
    id: string;
    capacityKg: number | null;
    remainingCapacityKg: number | null;
    onDuty: boolean | null;
    distanceMeters: number | null;
    legs: OlaFleetLeg[];
    overviewPolyline: string | null;
  }>;
  spillPackageIds: string[];
};

export async function olaFleetPlanner(
  input: {
    strategy: "optimal" | "fair";
    routePreference?: "fastest" | "shortest";
    vehicles: Array<{
      id: string;
      capacityInKG: number;
      startTime?: { hour: number; minutes: number };
      endTime?: { hour: number; minutes: number };
      startLocation?: { lat: number; lng: number };
    }>;
    packages: Array<{
      id: string;
      weightInGrams: number;
      loadingLocation?: { lat: number; lng: number };
      unloadingLocation?: { lat: number; lng: number };
      loadingTimeInMinutes?: number;
      unloadingTimeInMinutes?: number;
    }>;
  },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<OlaFleetPlan>> {
  const invalid = (message: string): never => {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", message, { transient: false });
  };
  if (input.strategy !== "optimal" && input.strategy !== "fair") {
    invalid("Fleet Planner strategy must be optimal or fair");
  }
  if (input.routePreference !== undefined && input.routePreference !== "fastest" && input.routePreference !== "shortest") {
    invalid("Fleet Planner route preference must be fastest or shortest");
  }
  if (!Array.isArray(input.vehicles) || input.vehicles.length < 1 || input.vehicles.length > 20 ||
      !Array.isArray(input.packages) || input.packages.length < 1 || input.packages.length > 100) {
    invalid("Fleet Planner requires 1–20 vehicles and 1–100 packages");
  }

  const validateId = (id: string, seen: Set<string>) => {
    if (typeof id !== "string" || !/^[a-z0-9]+$/i.test(id) || seen.has(id)) {
      invalid("Fleet Planner IDs must be unique and alphanumeric within each collection");
    }
    seen.add(id);
  };
  const validateClock = (value: { hour: number; minutes: number } | undefined, label: string) => {
    if (!value) return undefined;
    if (!Number.isSafeInteger(value.hour) || value.hour < 0 || value.hour > 23) invalid(`Invalid ${label} hour`);
    if (!Number.isSafeInteger(value.minutes) || value.minutes < 0 || value.minutes > 59) invalid(`Invalid ${label} minutes`);
    return { hour: value.hour, minutes: value.minutes };
  };
  const validateLocation = (value: { lat: number; lng: number } | undefined) => {
    if (!value) return undefined;
    validateLatLng(value.lat, value.lng);
    return { lat: value.lat, lng: value.lng };
  };

  const vehicleIds = new Set<string>();
  const vehicles = input.vehicles.map((vehicle) => {
    validateId(vehicle.id, vehicleIds);
    if (!Number.isSafeInteger(vehicle.capacityInKG) || vehicle.capacityInKG <= 0) invalid("Invalid capacityInKG");
    return {
      id: vehicle.id,
      capacityInKG: vehicle.capacityInKG,
      ...(vehicle.startTime ? { startTime: validateClock(vehicle.startTime, "startTime") } : {}),
      ...(vehicle.endTime ? { endTime: validateClock(vehicle.endTime, "endTime") } : {}),
      ...(vehicle.startLocation ? { startLocation: validateLocation(vehicle.startLocation) } : {}),
    };
  });
  const packageIds = new Set<string>();
  const packages = input.packages.map((pkg) => {
    validateId(pkg.id, packageIds);
    if (!Number.isSafeInteger(pkg.weightInGrams) || pkg.weightInGrams <= 0) invalid("Invalid weightInGrams");
    if (!pkg.loadingLocation && !pkg.unloadingLocation) invalid("Package requires a loading or unloading location");
    for (const [value, label] of [[pkg.loadingTimeInMinutes, "loadingTimeInMinutes"], [pkg.unloadingTimeInMinutes, "unloadingTimeInMinutes"]] as const) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) invalid(`Invalid ${label}`);
    }
    return {
      id: pkg.id,
      weightInGrams: pkg.weightInGrams,
      ...(pkg.loadingLocation ? { loadingLocation: validateLocation(pkg.loadingLocation) } : {}),
      ...(pkg.unloadingLocation ? { unloadingLocation: validateLocation(pkg.unloadingLocation) } : {}),
      ...(pkg.loadingTimeInMinutes !== undefined ? { loadingTimeInMinutes: pkg.loadingTimeInMinutes } : {}),
      ...(pkg.unloadingTimeInMinutes !== undefined ? { unloadingTimeInMinutes: pkg.unloadingTimeInMinutes } : {}),
    };
  });

  const json = JSON.stringify({ packages, vehicles });
  if (Buffer.byteLength(json, "utf8") > 100_000) invalid("Fleet Planner input exceeds 100 KB");
  const boundary = `chai-${crypto.randomUUID()}`;
  const body = [
    `--${boundary}`,
    'Content-Disposition: form-data; name="input"; filename="input.json"',
    "Content-Type: application/json",
    "",
    json,
    `--${boundary}--`,
    "",
  ].join("\r\n");
  const params = new URLSearchParams({ strategy: input.strategy, api_key: getOlaMapsApiKey() });
  if (input.routePreference) params.set("route_preference", input.routePreference);
  const raw = await executeGuardedProviderPostJson<{
    vehicles?: Array<{
      vehicle?: {
        id?: string;
        original_capacity_in_KG?: number;
        remaining_capacity_after_assignment_in_KG?: number;
        on_duty?: boolean;
        distance_travelled_in_Meters?: number;
      };
      route?: {
        legs?: Array<{
          distance?: { value?: number };
          duration?: { value?: number };
          start_address?: string;
          end_address?: string;
          start_location?: { lat?: number; lng?: number };
          end_location?: { lat?: number; lng?: number };
          package_id?: string;
          polyline?: string;
        }>;
        overview_polyline?: string;
      };
    }>;
    spill_package_ids?: string[];
    total_distance_travelled_in_KMs?: number;
  }>({
    policy: { ...PROVIDER_POLICIES["ola-maps"], maxRetries: 0 },
    operation: "fleet_planner",
    url: `https://${OLA_MAPS_HOST}/routing/v1/fleetPlanner?${params}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: { ...getOlaMapsHeaders(), "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body,
    maxRequestBytes: 101_000,
    ctx,
  });

  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Array.isArray(raw.vehicles)) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps Fleet Planner returned an unexpected response");
  }
  const vehiclesNormalized = raw.vehicles
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry))
    .flatMap((entry) => {
      const vehicle = entry.vehicle && typeof entry.vehicle === "object" ? entry.vehicle as Record<string, unknown> : null;
      const id = typeof vehicle?.id === "string" ? sanitizeUntrustedText(vehicle.id).slice(0, 100) : "";
      if (!vehicle || !id) return [];
      const route = entry.route && typeof entry.route === "object" ? entry.route as Record<string, unknown> : null;
      const legs = Array.isArray(route?.legs)
        ? route.legs.filter((leg): leg is Record<string, unknown> => Boolean(leg) && typeof leg === "object" && !Array.isArray(leg)).map((leg) => {
            const start = normalizeCoordinates(
              (leg.start_location as Record<string, unknown> | undefined)?.lat,
              (leg.start_location as Record<string, unknown> | undefined)?.lng
            );
            const end = normalizeCoordinates(
              (leg.end_location as Record<string, unknown> | undefined)?.lat,
              (leg.end_location as Record<string, unknown> | undefined)?.lng
            );
            return {
              packageId: typeof leg.package_id === "string" ? sanitizeUntrustedText(leg.package_id).slice(0, 100) : null,
              distanceMeters: typeof (leg.distance as Record<string, unknown> | undefined)?.value === "number" ? (leg.distance as { value: number }).value : null,
              durationSeconds: typeof (leg.duration as Record<string, unknown> | undefined)?.value === "number" ? (leg.duration as { value: number }).value : null,
              startAddress: typeof leg.start_address === "string" ? sanitizeUntrustedText(leg.start_address).slice(0, 300) : null,
              endAddress: typeof leg.end_address === "string" ? sanitizeUntrustedText(leg.end_address).slice(0, 300) : null,
              start,
              end,
              polyline: typeof leg.polyline === "string" ? leg.polyline.slice(0, 20000) : null,
            };
          })
        : [];
      return [{
        id,
        capacityKg: typeof vehicle.original_capacity_in_KG === "number" ? vehicle.original_capacity_in_KG : null,
        remainingCapacityKg: typeof vehicle.remaining_capacity_after_assignment_in_KG === "number" ? vehicle.remaining_capacity_after_assignment_in_KG : null,
        onDuty: typeof vehicle.on_duty === "boolean" ? vehicle.on_duty : null,
        distanceMeters: typeof vehicle.distance_travelled_in_Meters === "number" ? vehicle.distance_travelled_in_Meters : null,
        legs,
        overviewPolyline: typeof route?.overview_polyline === "string" ? route.overview_polyline.slice(0, 40000) : null,
      }];
    });

  if (vehiclesNormalized.length === 0) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps Fleet Planner returned no usable vehicles");
  }
  return {
    provider: "ola-maps",
    operation: "fleet_planner",
    data: {
      strategy: input.strategy,
      totalDistanceKm: typeof raw.total_distance_travelled_in_KMs === "number" ? raw.total_distance_travelled_in_KMs : null,
      vehicles: vehiclesNormalized,
      spillPackageIds: Array.isArray(raw.spill_package_ids)
        ? raw.spill_package_ids.filter((id): id is string => typeof id === "string").map((id) => sanitizeUntrustedText(id).slice(0, 100))
        : [],
    },
    source: { name: "Ola Maps Fleet Planner", url: "https://maps.olakrutrim.com/docs/routing-apis/fleet-planner-api" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: vehiclesNormalized.some((v) => v.legs.length === 0) ? ["Ola Maps returned a vehicle without an assigned route."] : [],
  };
}
type OlaGeofence = {
  geofenceId: string;
  name: string;
  type: "circle" | "polygon";
  coordinates: Array<[number, number]>;
  radiusMeters: number | null;
  status: string | null;
};

function normalizeGeofence(record: Record<string, unknown>): OlaGeofence | null {
  const id = typeof record.geofenceId === "string" ? record.geofenceId.trim() : typeof record.id === "string" ? record.id.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) return null;
  const coordinates = Array.isArray(record.coordinates)
    ? record.coordinates.flatMap((pair) => {
        if (!Array.isArray(pair) || pair.length !== 2) return [];
        const latitude = pair[0];
        const longitude = pair[1];
        if (typeof latitude !== "number" || typeof longitude !== "number") return [];
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
        if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return [];
        return [[latitude, longitude] as [number, number]];
      })
    : [];
  return {
    geofenceId: id,
    name: typeof record.name === "string" ? sanitizeUntrustedText(record.name).slice(0, 200) : "Geofence",
    type: record.type === "polygon" ? "polygon" : "circle",
    coordinates,
    radiusMeters: typeof record.radius === "number" && Number.isFinite(record.radius) ? record.radius : null,
    status: typeof record.status === "string" ? sanitizeUntrustedText(record.status).slice(0, 40) : null,
  };
}

export async function olaManageGeofence(
  input: {
    action: "create" | "update" | "get" | "delete" | "list" | "status";
    geofenceId?: string;
    name?: string;
    latitude?: number;
    longitude?: number;
    radiusMeters?: number;
    entityLatitude?: number;
    entityLongitude?: number;
    page?: number;
    size?: number;
  },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<Record<string, unknown>>> {
  const apiKey = getOlaMapsApiKey();
  const baseUrl = `https://${OLA_MAPS_HOST}/places/v1/geofence`;

  if (input.action === "list") {
    const projectId = getOlaMapsProjectId();
    const page = input.page ?? 1;
    const size = input.size ?? 20;
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(size) || size < 1 || size > 100) {
      throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Geofence list requires a positive page and a size between 1 and 100", { transient: false });
    }
    const params = new URLSearchParams({
      page: String(page),
      size: String(size),
      projectId,
      api_key: apiKey,
    });
    const raw = await executeGuardedProviderGetJson<Record<string, unknown>>({
      policy: PROVIDER_POLICIES["ola-maps"],
      operation: "geofence_list",
      url: `https://${OLA_MAPS_HOST}/places/v1/geofences?${params}`,
      allowedHostnames: [OLA_MAPS_HOST],
      headers: getOlaMapsHeaders(),
      ctx,
    });
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Invalid geofence list response");
    }
    const items = Array.isArray(raw.geofences) ? raw.geofences : [];
    const geofences = items.flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const geofence = normalizeGeofence(item as Record<string, unknown>);
      return geofence ? [geofence] : [];
    });
    return {
      provider: "ola-maps",
      operation: "geofence_list",
      data: {
        page: typeof raw.page === "number" ? raw.page : page,
        size: typeof raw.size === "number" ? raw.size : size,
        total: typeof raw.total === "number" ? raw.total : geofences.length,
        geofences,
      },
      source: { name: "Ola Maps Geofencing", url: "https://maps.olakrutrim.com/docs" },
      retrievedAt: new Date().toISOString(),
      freshness: "live",
      cacheStatus: "BYPASS",
      warnings: [],
    };
  }

  if (input.action === "get" || input.action === "delete") {
    const id = typeof input.geofenceId === "string" ? input.geofenceId.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) {
      throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Invalid geofenceId", { transient: false });
    }
    const deleting = input.action === "delete";
    const raw = await executeGuardedProviderBodylessJson<unknown>(deleting ? "DELETE" : "GET", {
      policy: deleting ? { ...PROVIDER_POLICIES["ola-maps"], maxRetries: 0 } : PROVIDER_POLICIES["ola-maps"],
      operation: `geofence_${input.action}`,
      url: `${baseUrl}/${encodeURIComponent(id)}?api_key=${encodeURIComponent(apiKey)}`,
      allowedHostnames: [OLA_MAPS_HOST],
      headers: getOlaMapsHeaders(),
      ctx,
    });
    if (deleting) {
      const status = raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as Record<string, unknown>).status === "string"
        ? String((raw as Record<string, unknown>).status).toLowerCase()
        : "";
      const noContent = raw === PINNED_HTTP_NO_CONTENT;
      if (!noContent && !["deleted", "success", "ok"].includes(status)) {
        throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps did not confirm geofence deletion");
      }
      return {
        provider: "ola-maps",
        operation: "geofence_delete",
        data: { geofenceId: id, deleted: true },
        source: { name: "Ola Maps Geofencing", url: "https://maps.olakrutrim.com/docs" },
        retrievedAt: new Date().toISOString(),
        freshness: "live",
        cacheStatus: "BYPASS",
        warnings: [],
      };
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Invalid geofence response");
    }
    const geofence = normalizeGeofence(raw as Record<string, unknown>);
    if (!geofence) {
      throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Invalid geofence response");
    }
    return {
      provider: "ola-maps",
      operation: "geofence_get",
      data: { geofence },
      source: { name: "Ola Maps Geofencing", url: "https://maps.olakrutrim.com/docs" },
      retrievedAt: new Date().toISOString(),
      freshness: "live",
      cacheStatus: "BYPASS",
      warnings: [],
    };
  }

  if (input.action === "status") {
    const id = typeof input.geofenceId === "string" ? input.geofenceId.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) {
      throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Invalid geofenceId", { transient: false });
    }
    if (input.entityLatitude === undefined || input.entityLongitude === undefined) {
      throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "entityLatitude and entityLongitude are required", { transient: false });
    }
    validateLatLng(input.entityLatitude, input.entityLongitude);
    const params = new URLSearchParams({
      geofenceId: id,
      coordinates: `${input.entityLatitude},${input.entityLongitude}`,
      api_key: apiKey,
    });
    const raw = await executeGuardedProviderGetJson<{ geofenceId?: string; isInside?: boolean; message?: string }>({
      policy: PROVIDER_POLICIES["ola-maps"],
      operation: "geofence_status",
      url: `https://${OLA_MAPS_HOST}/places/v1/geofence/status?${params}`,
      allowedHostnames: [OLA_MAPS_HOST],
      headers: getOlaMapsHeaders(),
      ctx,
    });
    if (!raw || typeof raw !== "object" || typeof raw.isInside !== "boolean") {
      throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Invalid geofence status response");
    }
    return {
      provider: "ola-maps",
      operation: "geofence_status",
      data: {
        geofenceId: id,
        isInside: raw.isInside,
        message: typeof raw.message === "string" ? sanitizeUntrustedText(raw.message).slice(0, 300) : null,
      },
      source: { name: "Ola Maps Geofencing", url: "https://maps.olakrutrim.com/docs" },
      retrievedAt: new Date().toISOString(),
      freshness: "live",
      cacheStatus: "BYPASS",
      warnings: [],
    };
  }

  if (input.latitude === undefined || input.longitude === undefined) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "latitude and longitude are required", { transient: false });
  }
  validateLatLng(input.latitude, input.longitude);
  const projectId = getOlaMapsProjectId();

  const updating = input.action === "update";
  const id = input.geofenceId?.trim() ?? "";
  if (updating && !/^[A-Za-z0-9_-]{1,160}$/.test(id)) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Invalid geofenceId", { transient: false });
  }
  // The tool schema bounds these, but the adapter is also called directly, so it
  // validates independently against the documented 50–50000 m circle range.
  const radiusMeters = input.radiusMeters ?? 500;
  if (!Number.isSafeInteger(radiusMeters) || radiusMeters < 50 || radiusMeters > 50000) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Geofence radius must be an integer between 50 and 50000 metres", {
      transient: false,
    });
  }
  const geofenceName = sanitizeUntrustedText(String(input.name ?? "Geofence").trim()).slice(0, 200) || "Geofence";
  // The documented GeofenceCreateRequest requires type, radius, coordinates as
  // [lat, lng] pairs, status and projectId. The previous body sent a single
  // {lat,lng} object and omitted type/status/projectId, so it could not satisfy
  // the documented contract.
  const raw = await executeGuardedProviderWriteJson<Record<string, unknown>>(updating ? "PUT" : "POST", {
    policy: { ...PROVIDER_POLICIES["ola-maps"], maxRetries: 0 },
    operation: `geofence_${input.action}`,
    url: updating
      ? `${baseUrl}/${encodeURIComponent(id)}?api_key=${encodeURIComponent(apiKey)}`
      : `${baseUrl}?api_key=${encodeURIComponent(apiKey)}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    body: {
      name: geofenceName,
      type: "circle",
      radius: radiusMeters,
      coordinates: [[input.latitude, input.longitude]],
      status: "active",
      projectId,
    },
    ctx,
  });

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Invalid geofence write response");
  }
  const rawRecord = raw as Record<string, unknown>;
  const providerId =
    typeof rawRecord.geofenceId === "string"
      ? rawRecord.geofenceId
      : typeof rawRecord.id === "string"
        ? rawRecord.id
        : typeof rawRecord.geofence_id === "string"
          ? rawRecord.geofence_id
          : null;
  const resolvedId = providerId ?? (updating ? id : null);
  if (!resolvedId) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps did not return a geofence id");
  }
  const data = {
    geofenceId: resolvedId,
    name: geofenceName,
    type: "circle",
    latitude: input.latitude,
    longitude: input.longitude,
    radiusMeters,
    providerStatus:
      typeof rawRecord.status === "string"
        ? sanitizeUntrustedText(rawRecord.status).slice(0, 40)
        : null,
  };
  return {
    provider: "ola-maps",
    operation: `geofence_${input.action}`,
    data,
    source: { name: "Ola Maps Geofencing", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

type SliEnvelope = { success?: boolean; status?: string; message?: string; payload?: unknown; url?: string };

function extractSliPayload(raw: unknown): Record<string, unknown> | null {
  const entries = Array.isArray(raw) ? raw : [raw];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const payload = record.payload;
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      return payload as Record<string, unknown>;
    }
  }
  return null;
}

// The live imageId endpoint returns the identifier directly as a string
// (`payload: "e0ff..."`), while the published schema leaves payload untyped.
// Accept both the string form and the earlier object keyed by imageId.
function extractSliImageId(raw: unknown): string | null {
  const entries = Array.isArray(raw) ? raw : [raw];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const payload = (entry as Record<string, unknown>).payload;
    if (typeof payload === "string" && payload.trim()) {
      return sanitizeUntrustedText(payload.trim()).slice(0, 200);
    }
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      const id = readSliString(payload as Record<string, unknown>, ["imageId", "image_id", "id"]);
      if (id) return id;
    }
  }
  return null;
}

function readSliString(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return sanitizeUntrustedText(value.trim()).slice(0, 2000);
  }
  return null;
}

async function fetchStreetViewMetadata(
  imageId: string,
  ctx: RealtimeProviderRequest
): Promise<Record<string, unknown>> {
  const apiKey = getOlaMapsApiKey();
  const metadataParams = new URLSearchParams({ imageId, api_key: apiKey });
  const metadataRaw = await executeGuardedProviderGetJson<SliEnvelope[]>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "street_view_metadata",
    url: `https://${OLA_MAPS_HOST}/sli/v1/streetview/metadata?${metadataParams.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  const metadata = extractSliPayload(metadataRaw);
  if (!metadata) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps Street View returned no metadata");
  }
  return metadata;
}

export async function olaStreetViewImage(
  imageId: string,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ imageId: string; imageUrl: string }>> {
  const id = imageId.trim();
  if (!/^[A-Za-z0-9_-]{1,300}$/.test(id)) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Invalid Street View imageId", { transient: false });
  }
  const metadata = await fetchStreetViewMetadata(id, ctx);
  const imageUrl = readSliString(metadata, ["imageUrl", "image_url", "url"]);
  if (!imageUrl || !/^https:\/\//i.test(imageUrl)) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps Street View returned no usable image URL");
  }
  return {
    provider: "ola-maps",
    operation: "street_view_image",
    data: { imageId: id, imageUrl },
    source: { name: "Ola Maps Street View", url: "https://maps.olakrutrim.com/docs/street-view" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}
export async function olaStreetView(input: {
  latitude: number;
  longitude: number;
  radiusMeters?: number;
}, ctx: RealtimeProviderRequest): Promise<NormalizedRealtimeResult<{
  imageId: string;
  imageUrl: string;
  latitude: number | null;
  longitude: number | null;
  bearing: number | null;
}>> {
  validateLatLng(input.latitude, input.longitude);
  if (input.radiusMeters !== undefined && (!Number.isFinite(input.radiusMeters) || input.radiusMeters <= 0 || input.radiusMeters > 5000)) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Street View radius must be between 1 and 5000 metres", { transient: false });
  }
  const apiKey = getOlaMapsApiKey();
  const imageParams = new URLSearchParams({
    lat: String(input.latitude),
    lon: String(input.longitude),
    api_key: apiKey,
  });
  if (input.radiusMeters !== undefined) imageParams.set("radius", String(input.radiusMeters));
  const imageRaw = await executeGuardedProviderGetJson<SliEnvelope[]>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "street_view_image_id",
    url: `https://${OLA_MAPS_HOST}/sli/v1/streetview/imageId?${imageParams.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  const imageId = extractSliImageId(imageRaw);
  if (!imageId) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps Street View returned no image id");
  }

  const metadata = await fetchStreetViewMetadata(imageId, ctx);
  const imageUrl = readSliString(metadata, ["imageUrl", "image_url", "url"]);
  if (!imageUrl || !/^https:\/\//i.test(imageUrl)) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "Ola Maps Street View returned no usable image URL");
  }
  const latitude = typeof metadata?.latitude === "number" ? metadata.latitude : typeof metadata?.lat === "number" ? metadata.lat : null;
  const longitude = typeof metadata?.longitude === "number" ? metadata.longitude : typeof metadata?.lon === "number" ? metadata.lon : typeof metadata?.lng === "number" ? metadata.lng : null;
  const bearing = typeof metadata?.bearing === "number" ? metadata.bearing : null;
  return {
    provider: "ola-maps",
    operation: "street_view",
    data: { imageId, imageUrl, latitude, longitude, bearing },
    source: { name: "Ola Maps Street View", url: "https://maps.olakrutrim.com/docs/street-view" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export type OlaSpeedLimitPoint = { latitude: number; longitude: number };
export type OlaSpeedLimitEntry = { originalIndex: number; speedLimitKmh: number };

export async function olaSpeedLimits(
  points: OlaSpeedLimitPoint[],
  ctx: RealtimeProviderRequest,
  snapStrategy: "snaptoroad" | "nearestroad" = "snaptoroad"
): Promise<NormalizedRealtimeResult<{
  status: "SUCCESS" | "PARTIAL" | null;
  snappedPoints: Array<{ latitude: number; longitude: number; originalIndex: number }>;
  speedLimits: OlaSpeedLimitEntry[];
}>> {
  const apiKey = getOlaMapsApiKey();
  if (!Array.isArray(points) || points.length === 0 || points.length > 50) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "1 to 50 points are required for speedLimits", {
      transient: false,
    });
  }
  if (snapStrategy !== "snaptoroad" && snapStrategy !== "nearestroad") {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "snapStrategy must be snaptoroad or nearestroad", { transient: false });
  }
  for (const p of points) validateLatLng(p.latitude, p.longitude);
  const path = points.map((p) => `${p.latitude},${p.longitude}`).join("|");
  const params = new URLSearchParams({ points: path, snapStrategy, api_key: apiKey });
  const raw = await executeGuardedProviderGetJson<{
    status?: string;
    snappedPoints?: Array<{ location?: { latitude?: number; longitude?: number }; originalIndex?: number }>;
    speedLimits?: Array<{ originalIndex?: number; speedLimit?: number }>;
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "speed_limits",
    url: `https://${OLA_MAPS_HOST}/routing/v1/speedLimits?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });

  const snappedPoints = (Array.isArray(raw?.snappedPoints) ? raw.snappedPoints : []).flatMap((point) => {
    const coordinates = normalizeCoordinates(point.location?.latitude, point.location?.longitude);
    const originalIndex = point.originalIndex;
    if (!coordinates || typeof originalIndex !== "number" || !Number.isSafeInteger(originalIndex)) return [];
    if (originalIndex < 0 || originalIndex >= points.length) return [];
    return [{ latitude: coordinates.latitude, longitude: coordinates.longitude, originalIndex }];
  });
  const seenLimits = new Set<number>();
  const speedLimits = (Array.isArray(raw?.speedLimits) ? raw.speedLimits : []).flatMap((entry) => {
    if (typeof entry.originalIndex !== "number" || !Number.isSafeInteger(entry.originalIndex)) return [];
    if (entry.originalIndex < 0 || entry.originalIndex >= points.length) return [];
    if (typeof entry.speedLimit !== "number" || !Number.isFinite(entry.speedLimit)) return [];
    if (entry.speedLimit <= 0 || entry.speedLimit > 300) return [];
    if (seenLimits.has(entry.originalIndex)) return [];
    seenLimits.add(entry.originalIndex);
    return [{ originalIndex: entry.originalIndex, speedLimitKmh: entry.speedLimit }];
  });
  const status = raw?.status === "SUCCESS" || raw?.status === "PARTIAL" ? raw.status : null;
  const limitedIndexes = new Set(speedLimits.map((entry) => entry.originalIndex));
  const missing = snappedPoints.filter((point) => !limitedIndexes.has(point.originalIndex)).length;
  const warnings: string[] = [];
  if (status === "PARTIAL") warnings.push("Ola Maps returned partial speed-limit data; unsnapped points are omitted.");
  if (snappedPoints.length === 0) {
    warnings.push("Ola Maps could not snap any requested point to a road; no speed limits are available for these coordinates.");
  } else if (speedLimits.length === 0) {
    warnings.push(`Ola Maps snapped ${snappedPoints.length} point(s) but returned no speed-limit values; limits are missing rather than zero.`);
  } else if (missing > 0) {
    warnings.push(`Ola Maps returned speed limits for ${snappedPoints.length - missing} of ${snappedPoints.length} snapped points; missing limits are omitted rather than estimated.`);
  }

  return {
    provider: "ola-maps",
    operation: "speed_limits",
    data: { status, snappedPoints, speedLimits },
    source: { name: "Ola Maps Speed Limits", url: "https://maps.olakrutrim.com/docs/roads-apis/speed-limits-api" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings,
  };
}

export async function olaAdvancedPlacesSearch(): Promise<never> {
  throw new RealtimeProviderError(
    "PROVIDER_UNAVAILABLE", "ola-maps",
    "Ola Maps Advanced Nearby Search is unavailable until its query and response schemas are verified.",
    { transient: false }
  );
}

export async function olaAdvancedPlaceDetails(
  placeId: string,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<OlaPlaceItem>> {
  return fetchOlaPlaceDetails(placeId, ctx, true);
}

export async function olaAddressValidation(
  address: string,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ valid: boolean; formattedAddress: string; coordinates: { latitude: number; longitude: number } | null }>> {
  const apiKey = getOlaMapsApiKey();
  const q = typeof address === "string" ? address.trim().slice(0, 300) : "";
  if (!q) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Address is required", { transient: false });
  }
  const params = new URLSearchParams({ address: q, api_key: apiKey });
  const raw = await executeGuardedProviderGetJson<{
    result?: { valid?: boolean; formatted_address?: string; geometry?: { location?: { lat?: number; lng?: number } } };
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "address_validation",
    url: `https://${OLA_MAPS_HOST}/places/v1/addressvalidation?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });

  const loc = raw?.result?.geometry?.location;
  const coordinates = normalizeCoordinates(loc?.lat, loc?.lng);
  return {
    provider: "ola-maps",
    operation: "address_validation",
    data: {
      valid: Boolean(raw?.result?.valid),
      formattedAddress: sanitizeUntrustedText(String(raw?.result?.formatted_address ?? q)),
      coordinates,
    },
    source: { name: "Ola Maps Address Validation", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaPlacePhotos(
  photoReference: string
): Promise<NormalizedRealtimeResult<{ photoReference: string; photoUrl: string }>> {
  const ref = typeof photoReference === "string" ? photoReference.trim() : "";
  if (!ref) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "photoReference is required", { transient: false });
  }
  // H1: app-proxied URL; the server API key never reaches the client/model.
  const photoUrl = `/api/maps/photo?photo_reference=${encodeURIComponent(ref)}`;
  return {
    provider: "ola-maps",
    operation: "place_photos",
    data: { photoReference: ref, photoUrl },
    source: { name: "Ola Maps Place Photos", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}
