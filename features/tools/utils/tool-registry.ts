import crypto from "node:crypto";
import { tool, jsonSchema } from "ai";
import { analyzeCodeSnippet } from "@/features/agents/coding/coding-intelligence";
import { McpClientManager } from "@/features/integrations/mcp/mcp-client";
import { runDeepResearch } from "@/features/research/planning/deep-research";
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
  reorderTripStops,
  summarizePlaceIntelligence,
} from "@/features/maps/utils/phase6-intelligence";
import {
  getCricketMatchScorecard,
  getCricketMatches,
} from "@/features/realtime/providers/sports";
import {
  olaAddressValidation,
  olaAdvancedPlaceDetails,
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
import {
  claimGeofence,
  listOwnedGeofences,
  removeOwnedGeofence,
  requireOwnedGeofence,
  updateOwnedGeofence,
} from "@/features/realtime/geofence-ownership";
import { isToolGloballyEnabled } from "./admin-tool-controls";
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
  "get_current_location",
  "get_current_time",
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
  "advanced_place_details",
  "validate_address",
  "get_place_photo",
  "get_cricket_matches",
  "get_cricket_scorecard",
  "plan_trip",
  "compare_places",
  "deep_research",
  "analyze_code",
] as const;
export const REGISTERED_TOOL_SAFETY = {
  analyze_code: { class: "read-only", retry: "idempotent", scheduled: true },
  manage_geofence: { class: "sensitive", retry: "non_idempotent", scheduled: false },
} as const;
export type RegisteredToolSafety = (typeof REGISTERED_TOOL_SAFETY)[keyof typeof REGISTERED_TOOL_SAFETY];
const MAX_CSV_BYTES = 2 * 1024 * 1024;

// Ola Nearby Search only applies a category when the provider-native `types`
// value is supplied; a free-text keyword alone can return unrelated transit
// stops. Infer the common categories the model is instructed to pass.
const NEARBY_TYPE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:coffee|cafe|cafes|espresso|barista|tea\s*shop|chai)\b/i, "cafe"],
  [/\b(?:restaurants?|dinner|dine|dining|eatery)\b/i, "restaurant"],
  [/\b(?:pharmacy|chemist|medical\s+store|medicines?)\b/i, "pharmacy"],
  [/\b(?:atm|cash\s+machine)\b/i, "atm"],
  [/\b(?:banks?|branch)\b/i, "bank"],
  [/\b(?:hospitals?|clinic|emergency)\b/i, "hospital"],
  [/\b(?:petrol|fuel|gas\s+station|pump)\b/i, "petrol_station"],
  [/\b(?:hotels?|stay|lodge)\b/i, "hotel"],
  [/\b(?:museums?|gallery)\b/i, "museum"],
  [/\b(?:gyms?|fitness|workout)\b/i, "gym"],
  [/\b(?:supermarkets?|grocery|groceries)\b/i, "supermarket"],
  [/\b(?:malls?|shopping)\b/i, "shopping_mall"],
  [/\b(?:park|parks|garden)\b/i, "park"],
  [/\b(?:schools?|college|university)\b/i, "school"],
  [/\b(?:temples?|mosques?|church|gurudwara)\b/i, "place_of_worship"],
  [/\b(?:salon|barber|spa)\b/i, "beauty_salon"],
];

export function inferNearbyTypes(keyword: string | undefined): string | undefined {
  if (!keyword) return undefined;
  for (const [pattern, type] of NEARBY_TYPE_PATTERNS) {
    if (pattern.test(keyword)) return type;
  }
  return undefined;
}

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
  // A device location supplied with this request was already validated by the
  // server and is an explicit user answer to "where are you?", so weather for
  // exactly that point does not require a separate geocode round-trip.
  if (
    context.currentLocation &&
    Math.abs(context.currentLocation.latitude - latitude) <= 0.001 &&
    Math.abs(context.currentLocation.longitude - longitude) <= 0.001
  ) {
    return true;
  }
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
  const allTools = {
    ...(context?.userId
      ? {
          mcp_chaigpt_docs_search: tool({
            description:
              "[MCP:chaigpt-docs] Search approved ChaiGPT documentation via the allowlisted MCP server.",
            inputSchema: jsonSchema<{ query: string }>({
              type: "object",
              properties: {
                query: { type: "string", minLength: 1, maxLength: 300 },
              },
              required: ["query"],
              additionalProperties: false,
            }),
            execute: async (args) => {
              const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["query"]);
              if (keyErr) return { error: keyErr };
              if (!context?.userId) {
                return { error: "Authentication required for MCP tool execution" };
              }
              const manager = new McpClientManager();
              try {
                return await manager.executeMcpCall(
                  {
                    userId: context.userId,
                    serverId: "chaigpt-docs",
                    toolName: "search",
                    grantedScopes: ["docs:read"],
                    arguments: { query: args.query },
                  },
                  async () => {
                    throw new Error("MCP live transport is disabled until server endpoint is configured");
                  },
                  { checkRevocation: true, signal: context.signal }
                );
              } catch (err) {
                return { error: err instanceof Error ? err.message : "MCP execution failed" };
              }
            },
          }),
        }
      : {}),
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
        "Find places near a location using Ola Maps Nearby Search. For near-me requests, use the supplied current device location automatically; do not ask for coordinates. For an explicit area, geocode it first. If neither a current device location nor explicit coordinates are available, ask the user to specify an area. Always pass `types` for a category request (coffee shop -> 'cafe', restaurant -> 'restaurant', pharmacy -> 'pharmacy', atm -> 'atm', hospital -> 'hospital', fuel -> 'petrol_station', museum -> 'museum', gym -> 'gym'). Without `types` Ola ignores the category and returns unrelated places such as transit stops. Results are returned nearest first with distanceMeters.",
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
            types: args.types ?? inferNearbyTypes(args.keyword),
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
    get_current_location: tool({
      description:
        "Return the user's current device location captured for this request (approximate coordinates, accuracy, and a resolved address when available). Only use when the user explicitly asked where they are or for something at their current location.",
      inputSchema: jsonSchema<Record<string, never>>({
        type: "object",
        properties: {},
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, []);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const current = context?.currentLocation;
        if (!current) {
          return {
            error: "No current location was shared for this request. Ask the user to allow location access and try again.",
            doNotFabricate: true,
          };
        }
        let address: string | null = null;
        if (context?.userId) {
          try {
            address = (
              await olaReverseGeocode(current.latitude, current.longitude, {
                userId: context.userId,
                conversationId: context.conversationId,
                requestId: crypto.randomUUID(),
                signal: context.signal,
              })
            ).data.formattedAddress;
          } catch {
            // Coordinates remain useful even when the optional address lookup fails.
          }
        }
        return {
          latitude: current.latitude,
          longitude: current.longitude,
          accuracyMeters: current.accuracyMeters ?? null,
          capturedAt: new Date(current.capturedAt).toISOString(),
          approximate: true,
          address,
          note: "Device location is approximate; use accuracyMeters to describe confidence.",
        };
      },
    }),
    get_current_time: tool({
      description:
        "Return the authoritative current date and time. Use this for questions asking for the current date, time, day, timezone, or now. Accepts an optional IANA timezone such as Asia/Kolkata or America/New_York.",
      inputSchema: jsonSchema<{ timezone?: string }>({
        type: "object",
        properties: { timezone: { type: "string", minLength: 1, maxLength: 80 } },
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["timezone"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        const timezone = args.timezone?.trim() || "UTC";
        try {
          const now = new Date();
          const parts = new Intl.DateTimeFormat("en-GB", {
            dateStyle: "full",
            timeStyle: "long",
            timeZone: timezone,
          }).formatToParts(now);
          return {
            iso: now.toISOString(),
            timezone,
            formatted: parts.map((part) => part.value).join(""),
            source: "server clock",
          };
        } catch {
          return { error: "Invalid IANA timezone. Use a timezone such as UTC or Asia/Kolkata.", doNotFabricate: true };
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
      description: "Get directions, distance, duration, alternatives, and turn-by-turn steps between origin and destination using Ola Maps. Optional waypoints are intermediate stops in order (max 25).",
      inputSchema: jsonSchema<{
        originLat: number;
        originLng: number;
        destLat: number;
        destLng: number;
        mode?: "driving" | "walking" | "bike" | "auto";
        waypoints?: Array<{ latitude: number; longitude: number }>;
      }>({
        type: "object",
        properties: {
          originLat: { type: "number", minimum: -90, maximum: 90 },
          originLng: { type: "number", minimum: -180, maximum: 180 },
          destLat: { type: "number", minimum: -90, maximum: 90 },
          destLng: { type: "number", minimum: -180, maximum: 180 },
          mode: { type: "string", enum: ["driving", "walking", "bike", "auto"] },
          waypoints: {
            type: "array",
            minItems: 1,
            maxItems: 25,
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
          "waypoints",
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
      description: "Compute an optimized route order using Ola Maps (2–25 locations). If waypointOrder is null, say the stop order is unavailable and do not claim optimization succeeded.",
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
      description: "Assign packages to vehicles with Ola Maps Fleet Planner. Requires 1-20 alphanumeric vehicle IDs with capacities in kg and 1-100 alphanumeric package IDs with weights in grams and a loading or unloading location. Returns normalized assignments; never invent assignments.",
      inputSchema: jsonSchema<{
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
      }>({
        type: "object",
        properties: {
          strategy: { type: "string", enum: ["optimal", "fair"], description: "optimal minimises distance; fair balances work across vehicles." },
          routePreference: { type: "string", enum: ["fastest", "shortest"] },
          vehicles: {
            type: "array",
            minItems: 1,
            maxItems: 20,
            items: {
              type: "object",
              properties: {
                id: { type: "string", pattern: "^[A-Za-z0-9]+$", minLength: 1, maxLength: 100 },
                capacityInKG: { type: "integer", minimum: 1 },
                startTime: {
                  type: "object",
                  properties: {
                    hour: { type: "integer", minimum: 0, maximum: 23 },
                    minutes: { type: "integer", minimum: 0, maximum: 59 },
                  },
                  required: ["hour", "minutes"],
                  additionalProperties: false,
                },
                endTime: {
                  type: "object",
                  properties: {
                    hour: { type: "integer", minimum: 0, maximum: 23 },
                    minutes: { type: "integer", minimum: 0, maximum: 59 },
                  },
                  required: ["hour", "minutes"],
                  additionalProperties: false,
                },
                startLocation: {
                  type: "object",
                  properties: {
                    lat: { type: "number", minimum: -90, maximum: 90 },
                    lng: { type: "number", minimum: -180, maximum: 180 },
                  },
                  required: ["lat", "lng"],
                  additionalProperties: false,
                },
              },
              required: ["id", "capacityInKG"],
              additionalProperties: false,
            },
          },
          packages: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            items: {
              type: "object",
              properties: {
                id: { type: "string", pattern: "^[A-Za-z0-9]+$", minLength: 1, maxLength: 100 },
                weightInGrams: { type: "integer", minimum: 1 },
                loadingLocation: {
                  type: "object",
                  properties: {
                    lat: { type: "number", minimum: -90, maximum: 90 },
                    lng: { type: "number", minimum: -180, maximum: 180 },
                  },
                  required: ["lat", "lng"],
                  additionalProperties: false,
                },
                unloadingLocation: {
                  type: "object",
                  properties: {
                    lat: { type: "number", minimum: -90, maximum: 90 },
                    lng: { type: "number", minimum: -180, maximum: 180 },
                  },
                  required: ["lat", "lng"],
                  additionalProperties: false,
                },
                loadingTimeInMinutes: { type: "integer", minimum: 0 },
                unloadingTimeInMinutes: { type: "integer", minimum: 0 },
              },
              required: ["id", "weightInGrams"],
              additionalProperties: false,
            },
          },
        },
        required: ["strategy", "vehicles", "packages"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["strategy", "routePreference", "vehicles", "packages"]);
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
      description:
        "Create, update, read, list, delete, or check Ola Maps geofences. Every operation is scoped to the signed-in user: geofences created here are claimed server-side and cannot be read or changed by another user. Delete requires the exact geofenceId and is irreversible.",
      inputSchema: jsonSchema<{
        action: "create" | "update" | "get" | "list" | "delete" | "status";
        geofenceId?: string;
        name?: string;
        latitude?: number;
        longitude?: number;
        radiusMeters?: number;
        entityLatitude?: number;
        entityLongitude?: number;
        page?: number;
        size?: number;
      }>({
        type: "object",
        properties: {
          action: { type: "string", enum: ["create", "update", "get", "list", "delete", "status"] },
          geofenceId: { type: "string", minLength: 1, maxLength: 160 },
          name: { type: "string", minLength: 1, maxLength: 200 },
          latitude: { type: "number", minimum: -90, maximum: 90 },
          longitude: { type: "number", minimum: -180, maximum: 180 },
          radiusMeters: { type: "integer", minimum: 50, maximum: 50000 },
          entityLatitude: { type: "number", minimum: -90, maximum: 90 },
          entityLongitude: { type: "number", minimum: -180, maximum: 180 },
          page: { type: "integer", minimum: 1 },
          size: { type: "integer", minimum: 1, maximum: 100 },
        },
        required: ["action"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, [
          "action", "geofenceId", "name", "latitude", "longitude", "radiusMeters",
          "entityLatitude", "entityLongitude", "page", "size",
        ]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        const ctx = {
          userId: context.userId,
          conversationId: context.conversationId,
          requestId: crypto.randomUUID(),
          signal: context.signal,
        };
        const needsId = args.action !== "create" && args.action !== "list";
        if (needsId && !args.geofenceId) {
          return { error: "geofenceId is required for this action", doNotFabricate: true };
        }
        if (args.action === "create" || args.action === "update") {
          if (args.latitude === undefined || args.longitude === undefined) {
            return { error: "latitude and longitude are required to create or update a geofence", doNotFabricate: true };
          }
        }
        if (args.action === "status" && (args.entityLatitude === undefined || args.entityLongitude === undefined)) {
          return { error: "entityLatitude and entityLongitude are required to check geofence status", doNotFabricate: true };
        }
        try {
          if (args.action === "list") {
            const geofences = await listOwnedGeofences(context.userId);
            return {
              provider: "ola-maps",
              operation: "geofence_list",
              data: { geofences, total: geofences.length },
              source: { name: "ChaiGPT geofence ownership", url: "https://maps.olakrutrim.com/docs" },
              retrievedAt: new Date().toISOString(),
              freshness: "live",
              cacheStatus: "BYPASS",
              warnings: [],
            };
          }
          const geofenceId = args.geofenceId;
          if (args.action === "get") {
            await requireOwnedGeofence(context.userId, geofenceId as string);
            const result = await olaManageGeofence({ action: "get", geofenceId }, ctx);
            return { ...result, data: { ...result.data, geofence: result.data.geofence } };
          }
          if (args.action === "status") {
            await requireOwnedGeofence(context.userId, geofenceId as string);
            return await olaManageGeofence({
              action: "status",
              geofenceId,
              entityLatitude: args.entityLatitude,
              entityLongitude: args.entityLongitude,
            }, ctx);
          }
          if (args.action === "delete") {
            await requireOwnedGeofence(context.userId, geofenceId as string);
            const result = await olaManageGeofence({ action: "delete", geofenceId }, ctx);
            await removeOwnedGeofence(context.userId, geofenceId as string);
            return result;
          }
          if (args.action === "update") {
            const current = await requireOwnedGeofence(context.userId, geofenceId as string);
            const result = await olaManageGeofence({
              action: "update",
              geofenceId,
              name: args.name ?? current.name,
              latitude: args.latitude,
              longitude: args.longitude,
              radiusMeters: args.radiusMeters,
            }, ctx);
            const owned = await updateOwnedGeofence(context.userId, {
              geofenceId: geofenceId as string,
              name: typeof result.data.name === "string" ? result.data.name : current.name,
              latitude: args.latitude as number,
              longitude: args.longitude as number,
              radiusMeters: typeof result.data.radiusMeters === "number" ? result.data.radiusMeters : 500,
              providerStatus: typeof result.data.providerStatus === "string" ? result.data.providerStatus : null,
            });
            return { ...result, data: { geofence: owned } };
          }
          const result = await olaManageGeofence({
            action: "create",
            name: args.name,
            latitude: args.latitude,
            longitude: args.longitude,
            radiusMeters: args.radiusMeters,
          }, ctx);
          const createdId = typeof result.data.geofenceId === "string" ? result.data.geofenceId : "";
          if (!createdId) {
            return { error: "Ola Maps did not return a usable geofence id; ownership was not claimed.", doNotFabricate: true };
          }
          const owned = await claimGeofence(context.userId, {
            geofenceId: createdId,
            name: typeof result.data.name === "string" ? result.data.name : "Geofence",
            latitude: args.latitude as number,
            longitude: args.longitude as number,
            radiusMeters: typeof result.data.radiusMeters === "number" ? result.data.radiusMeters : 500,
            providerStatus: typeof result.data.providerStatus === "string" ? result.data.providerStatus : null,
          });
          return { ...result, data: { geofence: owned } };
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Geofence operation failed", doNotFabricate: true };
        }
      },
    }),
    street_view: tool({
      description: "Find the nearest Ola Maps Street View image for a latitude/longitude and return its metadata plus a same-origin image path. Use only when the user asks to see a street-level view; do not claim imagery exists when the tool reports none.",
      inputSchema: jsonSchema<{
        latitude: number;
        longitude: number;
        radiusMeters?: number;
      }>({
        type: "object",
        properties: {
          latitude: { type: "number", minimum: -90, maximum: 90 },
          longitude: { type: "number", minimum: -180, maximum: 180 },
          radiusMeters: { type: "integer", minimum: 1, maximum: 5000 },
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
          const result = await olaStreetView(args, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
          return {
            ...result,
            data: {
              imageId: result.data.imageId,
              latitude: result.data.latitude,
              longitude: result.data.longitude,
              bearing: result.data.bearing,
              imagePath: `/api/maps/streetview/image?imageId=${encodeURIComponent(result.data.imageId)}`,
            },
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Street View lookup failed", doNotFabricate: true };
        }
      },
    }),
    get_speed_limits: tool({
      description: "Get road speed limits for 1-50 coordinate points using Ola Maps. Results are per point; a missing limit is reported as missing, never estimated.",
      inputSchema: jsonSchema<{
        points: Array<{ latitude: number; longitude: number }>;
        snapStrategy?: "snaptoroad" | "nearestroad";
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
          snapStrategy: { type: "string", enum: ["snaptoroad", "nearestroad"] },
        },
        required: ["points"],
        additionalProperties: false,
      }),
      execute: async (args) => {
        const keyErr = rejectUnexpectedKeys(args as unknown as Record<string, unknown>, ["points", "snapStrategy"]);
        if (keyErr) return { error: keyErr, doNotFabricate: true };
        if (!context?.userId) return { error: "Unauthorized tool context" };
        try {
          return await olaSpeedLimits(args.points, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          }, args.snapStrategy);
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Speed limits lookup failed", doNotFabricate: true };
        }
      },
    }),
    advanced_place_details: tool({
      description: "Get place details by Ola Maps Place ID (name, address, coordinates, types) via the Ola Maps advanced details endpoint. Extended provider fields are not returned.",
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
          return await olaPlacePhotos(args.photoReference);
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Place photo lookup failed", doNotFabricate: true };
        }
      },
    }),
    get_cricket_matches: tool({
      description:
        "Get live cricket scores, upcoming fixtures, and completed match results via CricAPI.",
      inputSchema: jsonSchema<{
        status?: "live" | "upcoming" | "completed" | "all";
        search?: string;
      }>({
        type: "object",
        additionalProperties: false,
        properties: {
          status: {
            type: "string",
            enum: ["live", "upcoming", "completed", "all"],
          },
          search: { type: "string", minLength: 1, maxLength: 100 },
        },
      }),
      execute: async (input) => {
        if (!context?.userId) {
          return { error: "Authentication required", doNotFabricate: true };
        }
        try {
          rejectUnexpectedKeys(input, ["status", "search"]);
          return await getCricketMatches(input, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Cricket matches lookup failed",
            doNotFabricate: true,
          };
        }
      },
    }),
    get_cricket_scorecard: tool({
      description:
        "Get detailed cricket match scorecard and status for a specific matchId via CricAPI.",
      inputSchema: jsonSchema<{ matchId: string }>({
        type: "object",
        additionalProperties: false,
        properties: {
          matchId: { type: "string", minLength: 3, maxLength: 80 },
        },
        required: ["matchId"],
      }),
      execute: async (input) => {
        if (!context?.userId) {
          return { error: "Authentication required", doNotFabricate: true };
        }
        try {
          rejectUnexpectedKeys(input, ["matchId"]);
          return await getCricketMatchScorecard(input.matchId, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Cricket scorecard lookup failed",
            doNotFabricate: true,
          };
        }
      },
    }),
    plan_trip: tool({
      description:
        "Create and reorder a multi-destination trip itinerary and calculate route legs via Ola Maps. Validates each stop, optimizes stop order using Ola Maps route optimizer, then obtains confirmed route geometry and details for each leg. Never invents travel times or distances.",
      inputSchema: jsonSchema<{
        stops: Array<{ id: string; name: string; latitude: number; longitude: number }>;
        reorder?: { fromIndex: number; toIndex: number };
      }>({
        type: "object",
        additionalProperties: false,
        properties: {
          stops: {
            type: "array",
            minItems: 2,
            maxItems: 25,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                id: { type: "string", minLength: 1, maxLength: 60 },
                name: { type: "string", minLength: 1, maxLength: 120 },
                latitude: { type: "number", minimum: -90, maximum: 90 },
                longitude: { type: "number", minimum: -180, maximum: 180 },
              },
              required: ["id", "name", "latitude", "longitude"],
            },
          },
          reorder: {
            type: "object",
            additionalProperties: false,
            properties: {
              fromIndex: { type: "number", minimum: 0, maximum: 24 },
              toIndex: { type: "number", minimum: 0, maximum: 24 },
            },
            required: ["fromIndex", "toIndex"],
          },
        },
        required: ["stops"],
      }),
      execute: async (input) => {
        if (!context?.userId) {
          return { error: "Authentication required", doNotFabricate: true };
        }
        try {
          rejectUnexpectedKeys(input, ["stops", "reorder"]);
          const { stops, reorder } = input;
          if (!Array.isArray(stops) || stops.length < 2 || stops.length > 25) {
            return {
              error: "A trip must contain between 2 and 25 stops.",
              doNotFabricate: true,
            };
          }
          for (const stop of stops) {
            if (
              typeof stop.latitude !== "number" ||
              !Number.isFinite(stop.latitude) ||
              stop.latitude < -90 ||
              stop.latitude > 90 ||
              typeof stop.longitude !== "number" ||
              !Number.isFinite(stop.longitude) ||
              stop.longitude < -180 ||
              stop.longitude > 180
            ) {
              return {
                error: `Stop "${String(stop.name ?? "Unnamed")}" has invalid coordinates.`,
                doNotFabricate: true,
              };
            }
          }

          const orderedStops = reorder
            ? reorderTripStops(stops, reorder.fromIndex, reorder.toIndex)
            : [...stops];

          // Step 1: Optimize stop order using Ola Maps route optimizer.
          const optimized = await olaRouteOptimizer(
            orderedStops.map((s) => ({
              latitude: s.latitude,
              longitude: s.longitude,
            })),
            {
              userId: context.userId,
              conversationId: context.conversationId,
              requestId: crypto.randomUUID(),
              signal: context.signal,
            }
          );

          const optimizationSuggested =
            Array.isArray(optimized.data.waypointOrder) &&
            optimized.data.waypointOrder.length === orderedStops.length;

          // Step 2: Build confirmed legs between consecutive stops (in optimized
          // order when available, otherwise the user's provided order) using
          // Ola Maps directions so distance/duration/geometry come from the
          // provider rather than being invented.
          const optimizedOrder = optimizationSuggested
            ? (optimized.data.waypointOrder as number[])
            : orderedStops.map((_s, index) => index);
          const orderedWaypoints = optimizedOrder.map((index) => orderedStops[index]);

          const legs: Array<{
            from: string;
            to: string;
            distanceMeters: number | null;
            durationSeconds: number | null;
            routeCoordinates: Array<[number, number]>;
          }> = [];
          let totalDistanceMeters: number | null = null;
          let totalDurationSeconds: number | null = null;
          const allRouteCoordinates: Array<[number, number]> = [];

          for (let legIndex = 0; legIndex < orderedWaypoints.length - 1; legIndex++) {
            const from = orderedWaypoints[legIndex];
            const to = orderedWaypoints[legIndex + 1];
            try {
              const directions = await olaDirections(
                {
                  originLat: from.latitude,
                  originLng: from.longitude,
                  destLat: to.latitude,
                  destLng: to.longitude,
                  mode: "driving",
                },
                {
                  userId: context.userId,
                  conversationId: context.conversationId,
                  requestId: crypto.randomUUID(),
                  signal: context.signal,
                }
              );
              const legDistance = typeof directions.data.distanceMeters === "number" ? directions.data.distanceMeters : null;
              const legDuration = typeof directions.data.durationSeconds === "number" ? directions.data.durationSeconds : null;
              legs.push({
                from: String(from.name ?? "Unnamed stop"),
                to: String(to.name ?? "Unnamed stop"),
                distanceMeters: legDistance,
                durationSeconds: legDuration,
                routeCoordinates: Array.isArray(directions.data.routeCoordinates)
                  ? directions.data.routeCoordinates
                  : [],
              });
              if (legDistance !== null) {
                totalDistanceMeters = (totalDistanceMeters ?? 0) + legDistance;
              }
              if (legDuration !== null) {
                totalDurationSeconds = (totalDurationSeconds ?? 0) + legDuration;
              }
              allRouteCoordinates.push(...directions.data.routeCoordinates);
            } catch {
              legs.push({
                from: String(from.name ?? "Unnamed stop"),
                to: String(to.name ?? "Unnamed stop"),
                distanceMeters: null,
                durationSeconds: null,
                routeCoordinates: [],
              });
              // One unreachable leg must not discard the whole trip.
            }
          }

          const stopIntelligence = orderedStops.map((s) =>
            summarizePlaceIntelligence({ name: s.name })
          );

          const routeSummary = {
            id: "optimized",
            label: "Optimized Itinerary",
            distanceMeters: totalDistanceMeters,
            durationSeconds: totalDurationSeconds,
            optimizationSuggested,
          };

          const hasConfirmedResult =
            legs.length > 0 &&
            legs.some((leg) => leg.distanceMeters !== null || leg.durationSeconds !== null);

          // Do not report an apparently successful empty plan.
          if (!hasConfirmedResult && !optimizationSuggested) {
            return {
              error: "Ola Maps could not produce a usable route for these stops.",
              doNotFabricate: true,
            };
          }

          return {
            provider: "ola-maps",
            operation: "plan_trip",
            data: {
              stops: orderedStops,
              waypointOrder: optimizationSuggested ? optimizedOrder : null,
              routeSummary,
              legs,
              routeCoordinates: allRouteCoordinates,
              stopIntelligence,
              optimizationSuggested,
            },
            source: { name: "Ola Maps Route Optimizer", url: "https://maps.olakrutrim.com/docs" },
            retrievedAt: new Date().toISOString(),
            freshness: "live",
            cacheStatus: "BYPASS",
            warnings: optimizationSuggested
              ? []
              : ["Ola Maps did not provide a valid optimized stop order; the itinerary is shown in the order you provided."],
          };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Trip planning failed",
            doNotFabricate: true,
          };
        }
      },
    }),
    compare_places: tool({
      description:
        "Compare two or more places using only provider-returned fields and explicitly flag missing ratings, hours, or contact details.",
      inputSchema: jsonSchema<{
        places: Array<{
          name: string;
          rating?: number | null;
          openingHours?: string | null;
          phone?: string | null;
        }>;
      }>({
        type: "object",
        additionalProperties: false,
        properties: {
          places: {
            type: "array",
            minItems: 2,
            maxItems: 10,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                name: { type: "string", minLength: 1, maxLength: 120 },
                rating: { type: "number", minimum: 0, maximum: 5 },
                openingHours: { type: "string", maxLength: 200 },
                phone: { type: "string", maxLength: 40 },
              },
              required: ["name"],
            },
          },
        },
        required: ["places"],
      }),
      execute: async (input) => {
        if (!context?.userId) {
          return { error: "Authentication required", doNotFabricate: true };
        }
        try {
          rejectUnexpectedKeys(input, ["places"]);
          const comparisons = input.places.map((p) => summarizePlaceIntelligence(p));
          return {
            provider: "ola-maps",
            operation: "place_intelligence",
            data: { comparisons },
            retrievedAt: new Date().toISOString(),
            freshness: "reference",
            warnings: [],
          };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Place comparison failed",
            doNotFabricate: true,
          };
        }
      },
    }),
    deep_research: tool({
      description:
        "Execute structured multi-source web research via Tavily and return evidence-linked sources and limitations.",
      inputSchema: jsonSchema<{ objective: string }>({
        type: "object",
        additionalProperties: false,
        properties: {
          objective: { type: "string", minLength: 3, maxLength: 260 },
        },
        required: ["objective"],
      }),
      execute: async (input) => {
        if (!context?.userId) {
          return { error: "Authentication required", doNotFabricate: true };
        }
        if (context.signal?.aborted) {
          return { error: "Research cancelled by user", cancelled: true, doNotFabricate: true };
        }
        try {
          rejectUnexpectedKeys(input, ["objective"]);
          return await runDeepResearch(input.objective, {
            userId: context.userId,
            conversationId: context.conversationId,
            requestId: crypto.randomUUID(),
            signal: context.signal,
          });
        } catch (err) {
          if (context.signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
            return { error: "Research cancelled by user", cancelled: true, doNotFabricate: true };
          }
          return {
            error: err instanceof Error ? err.message : "Deep research failed",
            doNotFabricate: true,
          };
        }
      },
    }),
    analyze_code: tool({
      description:
        "Perform read-only static security and quality analysis on a code snippet.",
      inputSchema: jsonSchema<{ code: string }>({
        type: "object",
        additionalProperties: false,
        properties: {
          code: { type: "string", minLength: 1, maxLength: 20_000 },
        },
        required: ["code"],
      }),
      execute: async (input) => {
        if (!context?.userId) {
          return { error: "Authentication required", doNotFabricate: true };
        }
        try {
          rejectUnexpectedKeys(input, ["code"]);
          return analyzeCodeSnippet(input.code);
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Code analysis failed",
            doNotFabricate: true,
          };
        }
      },
    }),
  };
  return Object.fromEntries(
    Object.entries(allTools).filter(([name]) => isToolGloballyEnabled(name))
  ) as typeof allTools;
}
