import crypto from "node:crypto";
import { tool, jsonSchema } from "ai";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";
import { searchWebWithCitations } from "@/features/search/utils/web-search";
import { analyzeCsvDataset } from "@/features/analysis/utils/csv-analyzer";
import {
  getOpenMeteoWeather,
  geocodeWeatherLocation,
} from "@/features/realtime/providers/open-meteo";
import { getFrankfurterExchangeRate } from "@/features/realtime/providers/frankfurter";
import { searchWithTavily } from "@/features/realtime/providers/tavily";
import { extractWithTavily } from "@/features/realtime/providers/tavily-extract";
import {
  getStockDailyHistory,
  getStockQuote,
  searchStockSymbols,
} from "@/features/realtime/providers/alpha-vantage";
import {
  olaAddressValidation,
  olaAdvancedPlaceDetails,
  olaAdvancedPlacesSearch,
  olaDirections,
  olaDistanceMatrix,
  olaElevation,
  olaFleetPlanner,
  olaGeocode,
  olaManageGeofence,
  olaNearestRoads,
  olaPlaceDetails,
  olaPlacePhotos,
  olaPlacesNearbySearch,
  olaPlacesTextSearch,
  olaReverseGeocode,
  olaRouteOptimizer,
  olaSnapToRoad,
  olaSpeedLimits,
  olaStreetView,
} from "@/features/realtime/providers/ola-maps";
import type { UserLocation } from "@/features/maps/utils/user-location";

export const REGISTERED_TOOL_NAMES = [
  "web_search",
  "analyze_csv",
  "get_weather",
  "convert_currency",
  "search_stock_symbols",
  "get_stock_quote",
  "get_stock_daily_history",
  "geocode_weather_location",
  "search_places",
  "nearby_places",
  "geocode_location",
  "reverse_geocode",
  "get_place_details",
  "get_directions",
  "get_distance_matrix",
  "get_route_optimization",
  "get_elevation",
  "get_nearest_roads",
  "snap_to_road",
  "fleet_planner",
  "manage_geofence",
  "street_view",
  "get_speed_limits",
  "advanced_search_places",
  "advanced_place_details",
  "validate_address",
  "get_place_photo",
] as const;
const MAX_CSV_BYTES = 2 * 1024 * 1024;

export interface ToolExecutionContext {
  userId?: string;
  conversationId?: string;
  currentLocation?: UserLocation;
  requiresCurrentLocation?: boolean;
  signal?: AbortSignal;
}

export function rejectUnexpectedKeys(
  input: Record<string, unknown>,
  allowedKeys: readonly string[]
): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return "Invalid tool arguments object";
  }
  const extra = Object.keys(input).filter((k) => !allowedKeys.includes(k));
  if (extra.length > 0) {
    return `Unexpected tool properties: ${extra.join(", ")}`;
  }
  return null;
}

const verifiedWeatherCoords = new Map<string, Array<{ latitude: number; longitude: number }>>();

function recordVerifiedWeatherCoords(
  context: ToolExecutionContext | undefined,
  coords: Array<{ latitude: number; longitude: number }>
): void {
  if (!context?.userId || coords.length === 0) return;
  const key = `${context.conversationId ?? "default"}:${context.userId}`;
  const existing = verifiedWeatherCoords.get(key) ?? [];
  verifiedWeatherCoords.set(key, [...existing, ...coords].slice(-20));
}

function hasVerifiedWeatherCoords(
  context: ToolExecutionContext | undefined,
  latitude: number,
  longitude: number
): boolean {
  if (!context?.userId) return false;
  const key = `${context.conversationId ?? "default"}:${context.userId}`;
  const list = verifiedWeatherCoords.get(key);
  if (!list || list.length === 0) return false;
  return list.some(
    (c) => Math.abs(c.latitude - latitude) <= 0.001 && Math.abs(c.longitude - longitude) <= 0.001
  );
}

/**
 * Returns the explicit server-side allowlisted tools for AI SDK `streamText`.
 * Only registered tools with validated schemas, ownership checks, and bounded execution may run.
 */
export function getRegisteredChatTools(context?: ToolExecutionContext) {
  return {
    web_search: tool({
      description:
        "Search the public web for fresh information and return verified source titles, domains, URLs, and snippets.",
      inputSchema: jsonSchema<{
        query: string;
        maxResults?: number;
        searchDepth?: "basic" | "advanced";
        extractContent?: boolean;
      }>({
        type: "object",
        properties: {
          query: { type: "string", minLength: 1, maxLength: 300, description: "Search query (max 300 chars)" },
          maxResults: { type: "integer", minimum: 1, maximum: 8, description: "Max results (1-8)" },
          searchDepth: { type: "string", enum: ["basic", "advanced"], description: "Optional search depth: 'basic' or 'advanced'" },
          extractContent: {
            type: "boolean",
            description: "Set true for detailed research questions needing full-page extracted content (top 3 URLs)",
          },
        },
        required: ["query"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "query",
          "maxResults",
          "searchDepth",
          "extractContent",
        ]);
        if (keyErr) return { error: keyErr, results: [] };
        const { query, maxResults, searchDepth, extractContent } = args;
        if (typeof query !== "string" || !query.trim()) {
          return { error: "Invalid search query", results: [] };
        }
        if (process.env.TAVILY_API_KEY?.trim() && context?.userId) {
          try {
            const reqId = crypto.randomUUID();
            const tavilyRes = await searchWithTavily(
              { query, maxResults, searchDepth },
              {
                userId: context.userId,
                conversationId: context.conversationId,
                requestId: reqId,
                signal: context.signal,
              }
            );
            const shouldExtract =
              (extractContent === true || searchDepth === "advanced") &&
              tavilyRes.data.results.length > 0;
            if (shouldExtract) {
              try {
                const ext = await extractWithTavily(
                  { urls: tavilyRes.data.results.slice(0, 3).map((r) => r.url) },
                  {
                    userId: context.userId,
                    conversationId: context.conversationId,
                    requestId: `${reqId}:extract`,
                    signal: context.signal,
                  }
                );
                const byUrl = new Map(ext.data.extracted.map((e) => [e.url, e.content]));
                return {
                  query: tavilyRes.data.query,
                  results: tavilyRes.data.results.map((r) => ({
                    ...r,
                    ...(byUrl.has(r.url) ? { extractedContent: byUrl.get(r.url) } : {}),
                  })),
                  provider: tavilyRes.provider,
                  freshness: tavilyRes.freshness,
                  cacheStatus: tavilyRes.cacheStatus,
                  retrievedAt: tavilyRes.retrievedAt,
                  extractedCount: ext.data.extracted.length,
                };
              } catch {
                // Fall back cleanly to search snippets if extraction fails
              }
            }
            return {
              query: tavilyRes.data.query,
              results: tavilyRes.data.results,
              provider: tavilyRes.provider,
              freshness: tavilyRes.freshness,
              cacheStatus: tavilyRes.cacheStatus,
              retrievedAt: tavilyRes.retrievedAt,
            };
          } catch {
            // Fall back to DuckDuckGo/Wikipedia if Tavily is unavailable
          }
        }
        return searchWebWithCitations(query, maxResults ?? 5);
      },
    }),
    analyze_csv: tool({
      description:
        "Deterministically analyze an uploaded CSV attachment (by attachmentId) or CSV text to compute row/column counts, missing values, and numeric min/max/mean/sum.",
      inputSchema: jsonSchema<{ attachmentId?: string; csvText?: string }>({
        type: "object",
        properties: {
          attachmentId: { type: "string", minLength: 1, maxLength: 128, description: "Authorized CSV attachment ID" },
          csvText: { type: "string", minLength: 1, maxLength: 200000, description: "Fallback raw CSV text" },
        },
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "attachmentId",
          "csvText",
        ]);
        if (keyErr) return { error: keyErr };
        const { attachmentId, csvText } = args;
        if (attachmentId) {
          if (!context?.userId || !context?.conversationId) {
            return { error: "Unauthorized attachment context" };
          }
          const att = await prisma.attachment.findFirst({
            where: {
              id: attachmentId,
              ownerId: context.userId,
              conversationId: context.conversationId,
              deletedAt: null,
              processingStatus: "READY",
            },
            select: {
              storageKey: true,
              mimeType: true,
              fileExtension: true,
              sizeBytes: true,
            },
          });
          if (!att) {
            return { error: "Attachment not found or access denied" };
          }
          if (att.mimeType !== "text/csv" && att.fileExtension !== "csv") {
            return { error: "Attachment is not a CSV file" };
          }
          if (att.sizeBytes > MAX_CSV_BYTES) {
            return { error: "CSV attachment exceeds 2MB analysis limit" };
          }
          const buf = await storage.getObject(att.storageKey);
          return analyzeCsvDataset(buf.toString("utf8").slice(0, 200_000));
        }

        if (typeof csvText !== "string" || !csvText.trim()) {
          return { error: "Empty CSV input" };
        }
        return analyzeCsvDataset(csvText.slice(0, 200_000));
      },
    }),
    get_weather: tool({
      description:
        "Get current weather plus hourly and daily forecasts for a latitude/longitude using Open-Meteo. If the user names a place, call geocode_weather_location first, ask for clarification when multiple results are returned, then use the selected result's coordinates and timezone. Distinguish precipitation probability (%) from precipitation amount (mm), and snowfall (cm); missing measurements are unavailable, not zero. Never guess coordinates, conditions, or measurements.",
      inputSchema: jsonSchema<{
        latitude: number;
        longitude: number;
        timezone?: string;
        forecastDays?: number;
      }>({
        type: "object",
        properties: {
          latitude: { type: "number", minimum: -90, maximum: 90, description: "Latitude (-90 to 90)" },
          longitude: { type: "number", minimum: -180, maximum: 180, description: "Longitude (-180 to 180)" },
          timezone: { type: "string", maxLength: 64, description: "IANA timezone or 'auto'" },
          forecastDays: { type: "integer", minimum: 1, maximum: 7, description: "Forecast days (1-7)" },
        },
        required: ["latitude", "longitude"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "latitude",
          "longitude",
          "timezone",
          "forecastDays",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const { latitude, longitude, timezone, forecastDays } = args;
        if (!context?.userId) {
          return { error: "Unauthorized tool context" };
        }
        if (!hasVerifiedWeatherCoords(context, latitude, longitude)) {
          return {
            error: "Coordinates must be obtained from geocode_weather_location first.",
            doNotFabricate: true,
            instruction:
              "Do not invent weather conditions or forecasts. Call geocode_weather_location first.",
          };
        }
        try {
          return await getOpenMeteoWeather(
            { latitude, longitude, timezone, forecastDays },
            {
              userId: context.userId,
              conversationId: context.conversationId,
              requestId: crypto.randomUUID(),
              signal: context.signal,
            }
          );
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Weather lookup failed",
            doNotFabricate: true,
            instruction:
              "Do not invent weather conditions or forecasts. Explain that the weather lookup is temporarily unavailable.",
          };
        }
      },
    }),
    convert_currency: tool({
      description:
        "Convert currencies or fetch daily ECB reference exchange rates (latest or historical YYYY-MM-DD) using Frankfurter.",
      inputSchema: jsonSchema<{
        from: string;
        to: string;
        amount?: number;
        date?: string;
      }>({
        type: "object",
        properties: {
          from: { type: "string", minLength: 3, maxLength: 3, description: "3-letter base ISO currency code (e.g. USD)" },
          to: { type: "string", minLength: 3, maxLength: 3, description: "3-letter target ISO currency code (e.g. INR)" },
          amount: { type: "number", minimum: 0, maximum: 1000000000, description: "Amount to convert (default 1)" },
          date: { type: "string", minLength: 10, maxLength: 10, description: "Optional historical date (YYYY-MM-DD)" },
        },
        required: ["from", "to"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "from",
          "to",
          "amount",
          "date",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const { from, to, amount, date } = args;
        if (!context?.userId) {
          return { error: "Unauthorized tool context" };
        }
        try {
          return await getFrankfurterExchangeRate(
            { from, to, amount, date },
            {
              userId: context.userId,
              conversationId: context.conversationId,
              requestId: crypto.randomUUID(),
              signal: context.signal,
            }
          );
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Currency conversion failed",
            doNotFabricate: true,
            instruction:
              "Do not invent, estimate, or approximate exchange rates. Inform the user that currency conversion is temporarily unavailable.",
          };
        }
      },
    }),
    search_stock_symbols: tool({
      description: "Search for stock/company ticker symbols using Alpha Vantage.",
      inputSchema: jsonSchema<{ keywords: string; maxResults?: number }>({
        type: "object",
        properties: {
          keywords: { type: "string", minLength: 1, maxLength: 100, description: "Company name or ticker keywords" },
          maxResults: { type: "integer", minimum: 1, maximum: 10, description: "Max matches (1-10)" },
        },
        required: ["keywords"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["keywords", "maxResults"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const { keywords, maxResults } = args;
        if (!context?.userId) {
          return { error: "Unauthorized tool context" };
        }
        try {
          return await searchStockSymbols(keywords, maxResults ?? 5, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Symbol search failed",
            doNotFabricate: true,
            instruction: "Do not invent stock symbols or prices.",
          };
        }
      },
    }),
    get_stock_quote: tool({
      description: "Get the latest available end-of-day/reference stock quote using Alpha Vantage.",
      inputSchema: jsonSchema<{ symbol: string }>({
        type: "object",
        properties: {
          symbol: { type: "string", minLength: 1, maxLength: 20, description: "Ticker symbol (e.g. IBM, RELIANCE.BSE)" },
        },
        required: ["symbol"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["symbol"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const { symbol } = args;
        if (!context?.userId) {
          return { error: "Unauthorized tool context" };
        }
        try {
          return await getStockQuote(symbol, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Stock quote lookup failed",
            doNotFabricate: true,
            instruction: "Do not invent or approximate stock prices.",
          };
        }
      },
    }),
    get_stock_daily_history: tool({
      description: "Get daily historical OHLCV stock prices and deterministic price-change summary using Alpha Vantage.",
      inputSchema: jsonSchema<{ symbol: string; days?: number }>({
        type: "object",
        properties: {
          symbol: { type: "string", minLength: 1, maxLength: 20, description: "Ticker symbol (e.g. IBM)" },
          days: { type: "integer", minimum: 2, maximum: 30, description: "Number of recent trading days (2-30)" },
        },
        required: ["symbol"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["symbol", "days"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const { symbol, days } = args;
        if (!context?.userId) {
          return { error: "Unauthorized tool context" };
        }
        try {
          return await getStockDailyHistory(symbol, days ?? 10, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Stock history lookup failed",
            doNotFabricate: true,
            instruction: "Do not invent historical stock prices.",
          };
        }
      },
    }),
    geocode_weather_location: tool({
      description: "Geocode a city or locality name using Open-Meteo Geocoding API before weather lookup.",
      inputSchema: jsonSchema<{ name: string; count?: number }>({
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 120, description: "City or locality name" },
          count: { type: "integer", minimum: 1, maximum: 10, description: "Max matches (1-10)" },
        },
        required: ["name"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["name", "count"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const { name, count } = args;
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          const res = await geocodeWeatherLocation(name, count ?? 5, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
          const coords = (res?.data?.matches ?? [])
            .filter((r) => typeof r.latitude === "number" && typeof r.longitude === "number")
            .map((r) => ({ latitude: r.latitude, longitude: r.longitude }));
          recordVerifiedWeatherCoords(context, coords);
          return res;
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Weather geocoding failed",
            doNotFabricate: true,
          };
        }
      },
    }),
    search_places: tool({
      description:
        "Search for places, businesses, or landmarks using Ola Maps text search. For near-me requests, use the supplied current device location automatically and force a live search. For explicit areas, geocode the area first and provide its coordinates.",
      inputSchema: jsonSchema<{
        query: string;
        latitude?: number;
        longitude?: number;
        radiusMeters?: number;
        maxResults?: number;
      }>({
        type: "object",
        properties: {
          query: { type: "string", minLength: 1, maxLength: 200 },
          latitude: { type: "number", minimum: -90, maximum: 90 },
          longitude: { type: "number", minimum: -180, maximum: 180 },
          radiusMeters: { type: "integer", minimum: 100, maximum: 50000 },
          maxResults: { type: "integer", minimum: 1, maximum: 20 },
        },
        required: ["query"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "query",
          "latitude",
          "longitude",
          "radiusMeters",
          "maxResults",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        if (
          context.requiresCurrentLocation &&
          !context.currentLocation &&
          (args.latitude === undefined || args.longitude === undefined)
        ) {
          return {
            error: "Your current location is required for this nearby search. Allow location access or specify an area.",
            doNotFabricate: true,
          };
        }
        try {
          return await olaPlacesTextSearch({
            ...args,
            ...(context.currentLocation
              ? {
                  latitude: context.currentLocation.latitude,
                  longitude: context.currentLocation.longitude,
                  forceLive: true,
                }
              : {}),
          }, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Place search failed",
            doNotFabricate: true,
          };
        }
      },
    }),
    nearby_places: tool({
      description:
        "Find places near a location using Ola Maps Nearby Search. For near-me requests, use the supplied current device location automatically; do not ask for coordinates. For an explicit area, geocode it first. If neither a current device location nor explicit coordinates are available, ask the user to specify an area.",
      inputSchema: jsonSchema<{
        latitude?: number;
        longitude?: number;
        keyword?: string;
        types?: string;
        radiusMeters?: number;
        maxResults?: number;
      }>({
        type: "object",
        properties: {
          latitude: { type: "number", minimum: -90, maximum: 90 },
          longitude: { type: "number", minimum: -180, maximum: 180 },
          keyword: { type: "string", maxLength: 120 },
          types: { type: "string", maxLength: 120 },
          radiusMeters: { type: "integer", minimum: 100, maximum: 50000 },
          maxResults: { type: "integer", minimum: 1, maximum: 20 },
        },
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "latitude",
          "longitude",
          "keyword",
          "types",
          "radiusMeters",
          "maxResults",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        if (
          context.requiresCurrentLocation &&
          !context.currentLocation &&
          (args.latitude === undefined || args.longitude === undefined)
        ) {
          return {
            error: "Your current location is required for this nearby search. Allow location access or specify an area.",
            doNotFabricate: true,
          };
        }
        const latitude = context.currentLocation?.latitude ?? args.latitude;
        const longitude = context.currentLocation?.longitude ?? args.longitude;
        if (latitude === undefined || longitude === undefined) {
          return {
            error: "A current location or explicit search area is required.",
            doNotFabricate: true,
          };
        }
        try {
          return await olaPlacesNearbySearch({
            ...args,
            latitude,
            longitude,
            forceLive: Boolean(context.currentLocation),
          }, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Nearby search failed",
            doNotFabricate: true,
          };
        }
      },
    }),
    geocode_location: tool({
      description: "Convert an address or place query to latitude/longitude using Ola Maps.",
      inputSchema: jsonSchema<{ address: string }>({
        type: "object",
        properties: { address: { type: "string", minLength: 1, maxLength: 300 } },
        required: ["address"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["address"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const { address } = args;
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaGeocode(address, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Geocoding failed", doNotFabricate: true };
        }
      },
    }),
    reverse_geocode: tool({
      description: "Convert latitude/longitude coordinates to a formatted address using Ola Maps.",
      inputSchema: jsonSchema<{ latitude: number; longitude: number }>({
        type: "object",
        properties: {
          latitude: { type: "number", minimum: -90, maximum: 90 },
          longitude: { type: "number", minimum: -180, maximum: 180 },
        },
        required: ["latitude", "longitude"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["latitude", "longitude"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const { latitude, longitude } = args;
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaReverseGeocode(latitude, longitude, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Reverse geocoding failed", doNotFabricate: true };
        }
      },
    }),
    get_place_details: tool({
      description: "Get details for an Ola Maps Place ID.",
      inputSchema: jsonSchema<{ placeId: string }>({
        type: "object",
        properties: { placeId: { type: "string", minLength: 1, maxLength: 200 } },
        required: ["placeId"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["placeId"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const { placeId } = args;
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaPlaceDetails(placeId, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Place details failed", doNotFabricate: true };
        }
      },
    }),
    get_directions: tool({
      description: "Get directions, distance, and duration between origin and destination coordinates using Ola Maps.",
      inputSchema: jsonSchema<{
        originLat: number;
        originLng: number;
        destLat: number;
        destLng: number;
        mode?: "driving" | "walking" | "bike" | "auto";
      }>({
        type: "object",
        properties: {
          originLat: { type: "number", minimum: -90, maximum: 90 },
          originLng: { type: "number", minimum: -180, maximum: 180 },
          destLat: { type: "number", minimum: -90, maximum: 90 },
          destLng: { type: "number", minimum: -180, maximum: 180 },
          mode: { type: "string", enum: ["driving", "walking", "bike", "auto"] },
        },
        required: ["originLat", "originLng", "destLat", "destLng"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "originLat",
          "originLng",
          "destLat",
          "destLng",
          "mode",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaDirections(args, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Directions failed", doNotFabricate: true };
        }
      },
    }),
    get_distance_matrix: tool({
      description: "Get distance and duration matrix for bounded origins and destinations (max 50 pairs) using Ola Maps.",
      inputSchema: jsonSchema<{
        origins: string[];
        destinations: string[];
        mode?: "driving" | "walking";
      }>({
        type: "object",
        properties: {
          origins: { type: "array", minItems: 1, maxItems: 10, items: { type: "string", minLength: 1, maxLength: 64 } },
          destinations: { type: "array", minItems: 1, maxItems: 10, items: { type: "string", minLength: 1, maxLength: 64 } },
          mode: { type: "string", enum: ["driving", "walking"] },
        },
        required: ["origins", "destinations"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "origins",
          "destinations",
          "mode",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaDistanceMatrix(args, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Distance matrix failed", doNotFabricate: true };
        }
      },
    }),
    get_route_optimization: tool({
      description: "Compute an optimized route order for multiple locations using Ola Maps Route Optimizer (2-25 locations).",
      inputSchema: jsonSchema<{
        locations: Array<{ latitude: number; longitude: number }>;
      }>({
        type: "object",
        properties: {
          locations: {
            type: "array",
            minItems: 2,
            maxItems: 25,
            items: {
              type: "object",
              properties: {
                latitude: { type: "number", minimum: -90, maximum: 90, description: "Latitude (-90 to 90)" },
                longitude: { type: "number", minimum: -180, maximum: 180, description: "Longitude (-180 to 180)" },
              },
              required: ["latitude", "longitude"],
              additionalProperties: false,
            },
          },
        },
        required: ["locations"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["locations"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaRouteOptimizer(args.locations, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Route optimization failed", doNotFabricate: true };
        }
      },
    }),
    get_elevation: tool({
      description: "Get elevation (meters) for a latitude/longitude coordinate using Ola Maps.",
      inputSchema: jsonSchema<{ latitude: number; longitude: number }>({
        type: "object",
        properties: {
          latitude: { type: "number", minimum: -90, maximum: 90, description: "Latitude (-90 to 90)" },
          longitude: { type: "number", minimum: -180, maximum: 180, description: "Longitude (-180 to 180)" },
        },
        required: ["latitude", "longitude"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["latitude", "longitude"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaElevation(args.latitude, args.longitude, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Elevation lookup failed", doNotFabricate: true };
        }
      },
    }),
    get_nearest_roads: tool({
      description: "Find nearest road segments for 1-100 coordinate points using Ola Maps Roads API.",
      inputSchema: jsonSchema<{ points: Array<{ latitude: number; longitude: number }> }>({
        type: "object",
        properties: {
          points: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            items: {
              type: "object",
              properties: {
                latitude: { type: "number", minimum: -90, maximum: 90 },
                longitude: { type: "number", minimum: -180, maximum: 180 },
              },
              required: ["latitude", "longitude"],
              additionalProperties: false,
            },
          },
        },
        required: ["points"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["points"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaNearestRoads(args.points, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Nearest roads lookup failed", doNotFabricate: true };
        }
      },
    }),
    snap_to_road: tool({
      description: "Snap 2-50 GPS coordinate points to the road network using Ola Maps Roads API.",
      inputSchema: jsonSchema<{ points: Array<{ latitude: number; longitude: number }> }>({
        type: "object",
        properties: {
          points: {
            type: "array",
            minItems: 2,
            maxItems: 50,
            items: {
              type: "object",
              properties: {
                latitude: { type: "number", minimum: -90, maximum: 90 },
                longitude: { type: "number", minimum: -180, maximum: 180 },
              },
              required: ["latitude", "longitude"],
              additionalProperties: false,
            },
          },
        },
        required: ["points"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["points"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaSnapToRoad(args.points, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Snap to road failed", doNotFabricate: true };
        }
      },
    }),
    fleet_planner: tool({
      description: "Plan optimal routes for a fleet of vehicles visiting multiple job locations using Ola Maps Fleet Planner.",
      inputSchema: jsonSchema<{
        vehicles: Array<{ id: string; startLat: number; startLng: number; capacity?: number }>;
        jobs: Array<{ id: string; lat: number; lng: number; demand?: number }>;
      }>({
        type: "object",
        properties: {
          vehicles: {
            type: "array",
            minItems: 1,
            maxItems: 50,
            items: {
              type: "object",
              properties: {
                id: { type: "string", minLength: 1, maxLength: 64 },
                startLat: { type: "number", minimum: -90, maximum: 90 },
                startLng: { type: "number", minimum: -180, maximum: 180 },
                capacity: { type: "integer", minimum: 1, maximum: 10000 },
              },
              required: ["id", "startLat", "startLng"],
              additionalProperties: false,
            },
          },
          jobs: {
            type: "array",
            minItems: 1,
            maxItems: 200,
            items: {
              type: "object",
              properties: {
                id: { type: "string", minLength: 1, maxLength: 64 },
                lat: { type: "number", minimum: -90, maximum: 90 },
                lng: { type: "number", minimum: -180, maximum: 180 },
                demand: { type: "integer", minimum: 1, maximum: 10000 },
              },
              required: ["id", "lat", "lng"],
              additionalProperties: false,
            },
          },
        },
        required: ["vehicles", "jobs"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["vehicles", "jobs"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaFleetPlanner(args, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Fleet planning failed", doNotFabricate: true };
        }
      },
    }),
    manage_geofence: tool({
      description: "Create, update, get, delete, or list geofences using Ola Maps Geofencing API.",
      inputSchema: jsonSchema<{
        action: "create" | "update" | "get" | "delete" | "list";
        geofenceId?: string;
        name?: string;
        latitude?: number;
        longitude?: number;
        radiusMeters?: number;
      }>({
        type: "object",
        properties: {
          action: { type: "string", enum: ["create", "update", "get", "delete", "list"] },
          geofenceId: { type: "string", minLength: 1, maxLength: 200 },
          name: { type: "string", minLength: 1, maxLength: 200 },
          latitude: { type: "number", minimum: -90, maximum: 90 },
          longitude: { type: "number", minimum: -180, maximum: 180 },
          radiusMeters: { type: "integer", minimum: 50, maximum: 50000 },
        },
        required: ["action"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "action", "geofenceId", "name", "latitude", "longitude", "radiusMeters",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaManageGeofence(args, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Geofence operation failed", doNotFabricate: true };
        }
      },
    }),
    street_view: tool({
      description: "Check Street View coverage, metadata, and get a Street View image URL for a location using Ola Maps.",
      inputSchema: jsonSchema<{
        latitude: number;
        longitude: number;
        radiusMeters?: number;
      }>({
        type: "object",
        properties: {
          latitude: { type: "number", minimum: -90, maximum: 90 },
          longitude: { type: "number", minimum: -180, maximum: 180 },
          radiusMeters: { type: "integer", minimum: 1, maximum: 500 },
        },
        required: ["latitude", "longitude"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "latitude", "longitude", "radiusMeters",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaStreetView(args, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Street View lookup failed", doNotFabricate: true };
        }
      },
    }),
    get_speed_limits: tool({
      description: "Get road speed limits for 1-50 coordinate points using Ola Maps.",
      inputSchema: jsonSchema<{
        points: Array<{ latitude: number; longitude: number }>;
      }>({
        type: "object",
        properties: {
          points: {
            type: "array",
            minItems: 1,
            maxItems: 50,
            items: {
              type: "object",
              properties: {
                latitude: { type: "number", minimum: -90, maximum: 90 },
                longitude: { type: "number", minimum: -180, maximum: 180 },
              },
              required: ["latitude", "longitude"],
              additionalProperties: false,
            },
          },
        },
        required: ["points"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["points"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaSpeedLimits(args.points, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Speed limits lookup failed", doNotFabricate: true };
        }
      },
    }),
    advanced_search_places: tool({
      description: "Advanced text search for places using Ola Maps with extended filters.",
      inputSchema: jsonSchema<{
        query: string;
        latitude?: number;
        longitude?: number;
        radiusMeters?: number;
        maxResults?: number;
      }>({
        type: "object",
        properties: {
          query: { type: "string", minLength: 1, maxLength: 300 },
          latitude: { type: "number", minimum: -90, maximum: 90 },
          longitude: { type: "number", minimum: -180, maximum: 180 },
          radiusMeters: { type: "integer", minimum: 100, maximum: 50000 },
          maxResults: { type: "integer", minimum: 1, maximum: 20 },
        },
        required: ["query"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "query", "latitude", "longitude", "radiusMeters", "maxResults",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaAdvancedPlacesSearch(args, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Advanced place search failed", doNotFabricate: true };
        }
      },
    }),
    advanced_place_details: tool({
      description: "Get extended place details by Ola Maps Place ID with additional fields.",
      inputSchema: jsonSchema<{ placeId: string }>({
        type: "object",
        properties: {
          placeId: { type: "string", minLength: 1, maxLength: 200 },
        },
        required: ["placeId"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["placeId"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaAdvancedPlaceDetails(args.placeId, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Advanced place details failed", doNotFabricate: true };
        }
      },
    }),
    validate_address: tool({
      description: "Validate and format a street address using Ola Maps Address Validation.",
      inputSchema: jsonSchema<{ address: string }>({
        type: "object",
        properties: {
          address: { type: "string", minLength: 1, maxLength: 300 },
        },
        required: ["address"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["address"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaAddressValidation(args.address, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Address validation failed", doNotFabricate: true };
        }
      },
    }),
    get_place_photo: tool({
      description: "Get a photo URL for an Ola Maps place photo reference.",
      inputSchema: jsonSchema<{ photoReference: string }>({
        type: "object",
        properties: {
          photoReference: { type: "string", minLength: 1, maxLength: 500 },
        },
        required: ["photoReference"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["photoReference"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaPlacePhotos(args.photoReference, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Place photo lookup failed", doNotFabricate: true };
        }
      },
    }),
  };
}
