import { sanitizeUntrustedText } from "@/features/context/utils/security";
import { PROVIDER_POLICIES } from "@/features/tools/utils/provider-policy";
import { buildRealtimeCacheKey, withRealtimeCache } from "../cache";
import { executeGuardedProviderGetJson, executeGuardedProviderPostJson } from "../http";
import {
  RealtimeProviderError,
  type NormalizedRealtimeResult,
  type RealtimeProviderRequest,
} from "../types";

const OLA_MAPS_HOST = "api.olamaps.io";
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

function getOlaMapsHeaders(): Record<string, string> {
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

function getOlaMapsApiKey(): string {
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

  const { value, cacheHit, cachedAt } = await withRealtimeCache(cacheKey, 600, async () => {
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
      ctx,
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
      return {
        placeId: sanitizeUntrustedText(String(p.place_id ?? "")),
        name: sanitizeUntrustedText(String(p.name ?? sf?.main_text ?? "Unknown")),
        address: sanitizeUntrustedText(String(p.formatted_address ?? p.description ?? "")),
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
        ctx,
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
          return {
            placeId: sanitizeUntrustedText(String(p.place_id ?? "")),
            name: sanitizeUntrustedText(String(p.name ?? "Unknown")),
            address: sanitizeUntrustedText(String(p.formatted_address ?? p.description ?? "")),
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
  }, { forceRefresh: input.forceLive });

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

  const { value, cacheHit, cachedAt } = await withRealtimeCache(cacheKey, 600, async () => {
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
      ctx,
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
    const list = (raw?.predictions ?? []).slice(0, maxResults);
    const places: OlaPlaceItem[] = list.map((p) => {
      const geo = p.geometry as { location?: { lat?: number; lng?: number } } | undefined;
      const coordinates = normalizeCoordinates(
        geo?.location?.lat,
        geo?.location?.lng
      );
      return {
        placeId: sanitizeUntrustedText(String(p.place_id ?? "")),
        name: sanitizeUntrustedText(String(p.name ?? "Unknown")),
        address: sanitizeUntrustedText(String(p.formatted_address ?? p.description ?? "")),
        latitude: coordinates?.latitude ?? null,
        longitude: coordinates?.longitude ?? null,
        types: Array.isArray(p.types) ? p.types.map((t) => sanitizeUntrustedText(String(t))) : [],
      };
    });
    return { places };
  }, { forceRefresh: input.forceLive });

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
  const apiKey = getOlaMapsApiKey();
  const cleanId = typeof placeId === "string" ? placeId.trim() : "";
  if (!PLACE_ID_RE.test(cleanId)) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Invalid Ola Place ID", {
      transient: false,
    });
  }
  const params = new URLSearchParams({ place_id: cleanId, api_key: apiKey });
  const raw = await executeGuardedProviderGetJson<{ result?: Record<string, unknown> }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "place_details",
    url: `https://${OLA_MAPS_HOST}/places/v1/details?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  const r = raw?.result ?? {};
  const geo = r.geometry as { location?: { lat?: number; lng?: number } } | undefined;
  const coordinates = normalizeCoordinates(
    geo?.location?.lat,
    geo?.location?.lng
  );
  return {
    provider: "ola-maps",
    operation: "place_details",
    data: {
      placeId: cleanId,
      name: sanitizeUntrustedText(String(r.name ?? "Unknown")),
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
    api_key: apiKey,
  });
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
  const leg = routeLegs[0];
  if (
    typeof leg?.distance !== "number" ||
    !Number.isFinite(leg.distance) ||
    leg.distance < 0 ||
    typeof leg?.duration !== "number" ||
    !Number.isFinite(leg.duration) ||
    leg.duration < 0
  ) {
    throw new RealtimeProviderError("INVALID_RESPONSE", "ola-maps", "No route found");
  }

  const steps = (leg.steps ?? [])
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
      distanceMeters: leg.distance,
      durationSeconds: leg.duration,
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
  const normalizedRows = (Array.isArray(raw?.rows) ? raw.rows : []).map((row, originIndex) => {
    const elements = (Array.isArray(row?.elements) ? row.elements : []).map((el, destinationIndex) => {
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
  return {
    provider: "ola-maps",
    operation: "nearest_roads",
    data: {
      results: (raw?.results ?? [])
        .filter((r) => typeof r.lat === "number" && typeof r.lng === "number")
        .map((r) => ({
          lat: r.lat as number,
          lng: r.lng as number,
          distanceMeters: typeof r.distance === "number" ? r.distance : null,
        })),
    },
    source: { name: "Ola Maps Roads API", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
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
    waypointOrder: number[];
    legs: Array<{ distanceMeters: number | null; durationSeconds: number | null }>;
    routeCoordinates: Array<{ lat: number; lng: number }>;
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
      waypoint_order?: number[];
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
  const waypointOrder = Array.isArray(route?.waypoint_order)
    ? route.waypoint_order.filter((idx): idx is number => typeof idx === "number" && Number.isInteger(idx))
    : locations.map((_, idx) => idx);
  const encodedPolyline =
    typeof route?.overview_polyline === "string"
      ? route.overview_polyline
      : typeof route?.overview_polyline?.points === "string"
        ? route.overview_polyline.points
        : "";
  const routeCoordinates: Array<{ lat: number; lng: number }> = [];
  if (encodedPolyline) {
    let index = 0;
    let lat = 0;
    let lng = 0;
    while (index < encodedPolyline.length) {
      let b = 0;
      let shift = 0;
      let result = 0;
      do {
        b = encodedPolyline.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && index < encodedPolyline.length);
      lat += result & 1 ? ~(result >> 1) : result >> 1;
      shift = 0;
      result = 0;
      do {
        b = encodedPolyline.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && index < encodedPolyline.length);
      lng += result & 1 ? ~(result >> 1) : result >> 1;
      routeCoordinates.push({ lat: lat / 1e5, lng: lng / 1e5 });
    }
  }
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
    warnings: [],
  };
}


export async function olaFleetPlanner(
  input: {
    vehicles: Array<{ id: string; startLat: number; startLng: number; capacity?: number }>;
    jobs: Array<{ id: string; lat: number; lng: number; demand?: number }>;
  },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ routes: Array<Record<string, unknown>>; unassignedJobs: string[] }>> {
  const apiKey = getOlaMapsApiKey();
  if (!Array.isArray(input.vehicles) || input.vehicles.length === 0 || !Array.isArray(input.jobs) || input.jobs.length === 0) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "At least one vehicle and one job are required", {
      transient: false,
    });
  }
  for (const v of input.vehicles) validateLatLng(v.startLat, v.startLng);
  for (const j of input.jobs) validateLatLng(j.lat, j.lng);

  const raw = await executeGuardedProviderPostJson<{
    routes?: Array<Record<string, unknown>>;
    unassigned_jobs?: string[];
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "fleet_planner",
    url: `https://${OLA_MAPS_HOST}/routing/v1/fleetPlanner?api_key=${encodeURIComponent(apiKey)}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    body: { vehicles: input.vehicles, jobs: input.jobs },
    ctx,
  });

  return {
    provider: "ola-maps",
    operation: "fleet_planner",
    data: {
      routes: Array.isArray(raw?.routes) ? raw.routes : [],
      unassignedJobs: Array.isArray(raw?.unassigned_jobs) ? raw.unassigned_jobs : [],
    },
    source: { name: "Ola Maps Fleet Planner", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaManageGeofence(
  input: {
    action: "create" | "update" | "get" | "delete" | "list";
    geofenceId?: string;
    name?: string;
    latitude?: number;
    longitude?: number;
    radiusMeters?: number;
  },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<Record<string, unknown>>> {
  const apiKey = getOlaMapsApiKey();
  const baseUrl = `https://${OLA_MAPS_HOST}/places/v1/geofence`;

  if (input.action === "list") {
    const raw = await executeGuardedProviderGetJson<Record<string, unknown>>({
      policy: PROVIDER_POLICIES["ola-maps"],
      operation: "geofence_list",
      url: `${baseUrl}?api_key=${encodeURIComponent(apiKey)}`,
      allowedHostnames: [OLA_MAPS_HOST],
      headers: getOlaMapsHeaders(),
      ctx,
    });
    return {
      provider: "ola-maps",
      operation: "geofence_list",
      data: raw ?? {},
      source: { name: "Ola Maps Geofencing", url: "https://maps.olakrutrim.com/docs" },
      retrievedAt: new Date().toISOString(),
      freshness: "live",
      cacheStatus: "BYPASS",
      warnings: [],
    };
  }

  if (input.action === "get" || input.action === "delete") {
    const id = typeof input.geofenceId === "string" ? input.geofenceId.trim() : "";
    if (!id) {
      throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "geofenceId is required", { transient: false });
    }
    const raw = await executeGuardedProviderGetJson<Record<string, unknown>>({
      policy: PROVIDER_POLICIES["ola-maps"],
      operation: `geofence_${input.action}`,
      url: `${baseUrl}/${encodeURIComponent(id)}?api_key=${encodeURIComponent(apiKey)}`,
      allowedHostnames: [OLA_MAPS_HOST],
      headers: getOlaMapsHeaders(),
      ctx,
    });
    return {
      provider: "ola-maps",
      operation: `geofence_${input.action}`,
      data: raw ?? { geofenceId: id, action: input.action },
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

  const raw = await executeGuardedProviderPostJson<Record<string, unknown>>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: `geofence_${input.action}`,
    url: input.geofenceId
      ? `${baseUrl}/${encodeURIComponent(input.geofenceId)}?api_key=${encodeURIComponent(apiKey)}`
      : `${baseUrl}?api_key=${encodeURIComponent(apiKey)}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    body: {
      name: input.name ?? "Geofence",
      coordinates: { lat: input.latitude, lng: input.longitude },
      radius: input.radiusMeters ?? 500,
    },
    ctx,
  });

  return {
    provider: "ola-maps",
    operation: `geofence_${input.action}`,
    data: raw ?? {},
    source: { name: "Ola Maps Geofencing", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaStreetView(
  input: { latitude: number; longitude: number; radiusMeters?: number },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ available: boolean; imageId: string | null; metadata: Record<string, unknown> | null; imageUrl: string | null }>> {
  const apiKey = getOlaMapsApiKey();
  validateLatLng(input.latitude, input.longitude);

  const params = new URLSearchParams({
    location: `${input.latitude},${input.longitude}`,
    radius: String(input.radiusMeters ?? 50),
    api_key: apiKey,
  });
  const raw = await executeGuardedProviderGetJson<{
    imageId?: string;
    status?: string;
    metadata?: Record<string, unknown>;
  }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "street_view",
    url: `https://${OLA_MAPS_HOST}/places/v1/streetview/metadata?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });

  const imageId = typeof raw?.imageId === "string" && raw.imageId.trim() ? raw.imageId.trim() : null;
  const imageUrl = imageId
    ? `https://${OLA_MAPS_HOST}/places/v1/streetview/image?imageId=${encodeURIComponent(imageId)}&api_key=${encodeURIComponent(apiKey)}`
    : null;

  return {
    provider: "ola-maps",
    operation: "street_view",
    data: {
      available: Boolean(imageId),
      imageId,
      metadata: raw?.metadata ?? null,
      imageUrl,
    },
    source: { name: "Ola Maps Street View", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaSpeedLimits(
  points: Array<{ latitude: number; longitude: number }>,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ speedLimits: Array<Record<string, unknown>> }>> {
  const apiKey = getOlaMapsApiKey();
  if (!Array.isArray(points) || points.length === 0 || points.length > 50) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "1 to 50 points are required for speedLimits", {
      transient: false,
    });
  }
  for (const p of points) validateLatLng(p.latitude, p.longitude);
  const path = points.map((p) => `${p.latitude},${p.longitude}`).join("|");
  const params = new URLSearchParams({ points: path, api_key: apiKey });
  const raw = await executeGuardedProviderGetJson<{ speedLimits?: Array<Record<string, unknown>> }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "speed_limits",
    url: `https://${OLA_MAPS_HOST}/routing/v1/speedLimits?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });

  return {
    provider: "ola-maps",
    operation: "speed_limits",
    data: { speedLimits: Array.isArray(raw?.speedLimits) ? raw.speedLimits : [] },
    source: { name: "Ola Maps Speed Limits", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}

export async function olaAdvancedPlacesSearch(
  input: { query: string; latitude?: number; longitude?: number; radiusMeters?: number; maxResults?: number },
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ query: string; places: OlaPlaceItem[] }>> {
  return olaPlacesTextSearch(input, ctx);
}

export async function olaAdvancedPlaceDetails(
  placeId: string,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<Record<string, unknown>>> {
  return olaPlaceDetails(placeId, ctx);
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
  photoReference: string,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ photoReference: string; photoUrl: string }>> {
  const apiKey = getOlaMapsApiKey();
  const ref = typeof photoReference === "string" ? photoReference.trim() : "";
  if (!ref) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "photoReference is required", { transient: false });
  }
  const photoUrl = `https://${OLA_MAPS_HOST}/places/v1/photo?photo_reference=${encodeURIComponent(ref)}&api_key=${encodeURIComponent(apiKey)}`;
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
