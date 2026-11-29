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
  const origin = (process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000").replace(/\/+$/, "");
  return {
    Origin: origin,
    Referer: `${origin}/`,
  };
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
    const list = (raw?.results ?? raw?.predictions ?? []).slice(0, maxResults);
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
      return {
        placeId: sanitizeUntrustedText(String(p.place_id ?? "")),
        name: sanitizeUntrustedText(String(p.name ?? "Unknown")),
        address: sanitizeUntrustedText(String(p.formatted_address ?? p.description ?? "")),
        latitude: typeof geo?.location?.lat === "number" ? geo.location.lat : null,
        longitude: typeof geo?.location?.lng === "number" ? geo.location.lng : null,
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
    mode !== "bicycling" &&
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
  const raw = await executeGuardedProviderGetJson<{ rows?: unknown[] }>({
    policy: PROVIDER_POLICIES["ola-maps"],
    operation: "distance_matrix",
    url: `https://${OLA_MAPS_HOST}/routing/v1/distanceMatrix?${params.toString()}`,
    allowedHostnames: [OLA_MAPS_HOST],
    headers: getOlaMapsHeaders(),
    ctx,
  });
  return {
    provider: "ola-maps",
    operation: "distance_matrix",
    data: { pairsCount: origins.length * destinations.length, rows: raw?.rows ?? [] },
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
): Promise<NormalizedRealtimeResult<{ distanceMeters: number | null; durationSeconds: number | null; summary: string }>> {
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
  const legs = route?.legs ?? [];
  const distanceMeters = legs.length > 0 ? legs.reduce((s, l) => s + (typeof l.distance === "number" ? l.distance : 0), 0) : null;
  const durationSeconds = legs.length > 0 ? legs.reduce((s, l) => s + (typeof l.duration === "number" ? l.duration : 0), 0) : null;
  return {
    provider: "ola-maps",
    operation: "route_optimizer",
    data: {
      distanceMeters,
      durationSeconds,
      summary: sanitizeUntrustedText(String(route?.summary ?? "")),
    },
    source: { name: "Ola Maps Route Optimizer", url: "https://maps.olakrutrim.com/docs" },
    retrievedAt: new Date().toISOString(),
    freshness: "live",
    cacheStatus: "BYPASS",
    warnings: [],
  };
}
