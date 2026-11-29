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
  olaDirections,
  olaDistanceMatrix,
  olaGeocode,
  olaPlaceDetails,
  olaPlacesNearbySearch,
  olaPlacesTextSearch,
  olaReverseGeocode,
  olaRouteOptimizer,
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
] as const;
const MAX_CSV_BYTES = 2 * 1024 * 1024;

export interface ToolExecutionContext {
  userId?: string;
  conversationId?: string;
  currentLocation?: UserLocation;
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
          query: { type: "string", description: "Search query (max 300 chars)" },
          maxResults: { type: "number", description: "Max results (1-8)" },
          searchDepth: { type: "string", description: "Optional search depth: 'basic' or 'advanced'" },
          extractContent: {
            type: "boolean",
            description: "Set true for detailed research questions needing full-page extracted content (top 3 URLs)",
          },
        },
        required: ["query"],
      }),
      execute: async ({ query, maxResults, searchDepth, extractContent }) => {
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
          attachmentId: { type: "string", description: "Authorized CSV attachment ID" },
          csvText: { type: "string", description: "Fallback raw CSV text" },
        },
      }),
      execute: async ({ attachmentId, csvText }) => {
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
          latitude: { type: "number", description: "Latitude (-90 to 90)" },
          longitude: { type: "number", description: "Longitude (-180 to 180)" },
          timezone: { type: "string", description: "IANA timezone or 'auto'" },
          forecastDays: { type: "number", description: "Forecast days (1-7)" },
        },
        required: ["latitude", "longitude"],
      }),
      execute: async ({ latitude, longitude, timezone, forecastDays }) => {
        if (!context?.userId) {
          return { error: "Unauthorized tool context" };
        }
        try {
          return await getOpenMeteoWeather(
            { latitude, longitude, timezone, forecastDays },
            {
              userId: context.userId,
              conversationId: context.conversationId,
              requestId: crypto.randomUUID(),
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
          from: { type: "string", description: "3-letter base ISO currency code (e.g. USD)" },
          to: { type: "string", description: "3-letter target ISO currency code (e.g. INR)" },
          amount: { type: "number", description: "Amount to convert (default 1)" },
          date: { type: "string", description: "Optional historical date (YYYY-MM-DD)" },
        },
        required: ["from", "to"],
      }),
      execute: async ({ from, to, amount, date }) => {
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
          keywords: { type: "string", description: "Company name or ticker keywords" },
          maxResults: { type: "number", description: "Max matches (1-10)" },
        },
        required: ["keywords"],
      }),
      execute: async ({ keywords, maxResults }) => {
        if (!context?.userId) {
          return { error: "Unauthorized tool context" };
        }
        try {
          return await searchStockSymbols(keywords, maxResults ?? 5, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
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
          symbol: { type: "string", description: "Ticker symbol (e.g. IBM, RELIANCE.BSE)" },
        },
        required: ["symbol"],
      }),
      execute: async ({ symbol }) => {
        if (!context?.userId) {
          return { error: "Unauthorized tool context" };
        }
        try {
          return await getStockQuote(symbol, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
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
          symbol: { type: "string", description: "Ticker symbol (e.g. IBM)" },
          days: { type: "number", description: "Number of recent trading days (2-30)" },
        },
        required: ["symbol"],
      }),
      execute: async ({ symbol, days }) => {
        if (!context?.userId) {
          return { error: "Unauthorized tool context" };
        }
        try {
          return await getStockDailyHistory(symbol, days ?? 10, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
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
          name: { type: "string", description: "City or locality name" },
          count: { type: "number", description: "Max matches (1-10)" },
        },
        required: ["name"],
      }),
      execute: async ({ name, count }) => {
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await geocodeWeatherLocation(name, count ?? 5, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
          });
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
          query: { type: "string" },
          latitude: { type: "number" },
          longitude: { type: "number" },
          radiusMeters: { type: "number" },
          maxResults: { type: "number" },
        },
        required: ["query"],
      }),
      execute: async (args) => {
        if (!context?.userId) return { error: "Unauthorized tool context" };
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
          latitude: { type: "number" },
          longitude: { type: "number" },
          keyword: { type: "string" },
          types: { type: "string" },
          radiusMeters: { type: "number" },
          maxResults: { type: "number" },
        },
      }),
      execute: async (args) => {
        if (!context?.userId) return { error: "Unauthorized tool context" };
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
        properties: { address: { type: "string" } },
        required: ["address"],
      }),
      execute: async ({ address }) => {
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaGeocode(address, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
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
        properties: { latitude: { type: "number" }, longitude: { type: "number" } },
        required: ["latitude", "longitude"],
      }),
      execute: async ({ latitude, longitude }) => {
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaReverseGeocode(latitude, longitude, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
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
        properties: { placeId: { type: "string" } },
        required: ["placeId"],
      }),
      execute: async ({ placeId }) => {
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaPlaceDetails(placeId, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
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
        mode?: "driving" | "walking" | "bicycling" | "auto";
      }>({
        type: "object",
        properties: {
          originLat: { type: "number" },
          originLng: { type: "number" },
          destLat: { type: "number" },
          destLng: { type: "number" },
          mode: { type: "string" },
        },
        required: ["originLat", "originLng", "destLat", "destLng"],
      }),
      execute: async (args) => {
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaDirections(args, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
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
          origins: { type: "array", items: { type: "string" } },
          destinations: { type: "array", items: { type: "string" } },
          mode: { type: "string" },
        },
        required: ["origins", "destinations"],
      }),
      execute: async (args) => {
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaDistanceMatrix(args, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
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
            items: {
              type: "object",
              properties: {
                latitude: { type: "number", description: "Latitude (-90 to 90)" },
                longitude: { type: "number", description: "Longitude (-180 to 180)" },
              },
              required: ["latitude", "longitude"],
            },
          },
        },
        required: ["locations"],
      }),
      execute: async (args) => {
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaRouteOptimizer(args.locations, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Route optimization failed", doNotFabricate: true };
        }
      },
    }),
  };
}
