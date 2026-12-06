import { sanitizeUntrustedText } from "@/features/context/utils/security";
import { PROVIDER_POLICIES } from "@/features/tools/utils/provider-policy";
import { buildRealtimeCacheKey, withRealtimeCache } from "../cache";
import { executeGuardedProviderGetJson } from "../http";
import {
  RealtimeProviderError,
  type NormalizedRealtimeResult,
  type RealtimeProviderRequest,
} from "../types";

const ALPHA_VANTAGE_HOST = "www.alphavantage.co";
const SYMBOL_SEARCH_TTL_SECONDS = 86_400; // 24 hours
const GLOBAL_QUOTE_TTL_SECONDS = 180; // 3 minutes
const DAILY_HISTORY_TTL_SECONDS = 21_600; // 6 hours
const SYMBOL_RE = /^[A-Za-z0-9.\-]{1,20}$/;

function getAlphaVantageApiKey(): string {
  const key = process.env.ALPHAVANTAGE_API_KEY?.trim();
  if (!key) {
    throw new RealtimeProviderError(
      "AUTH_CONFIG_ERROR",
      "alpha-vantage",
      "ALPHAVANTAGE_API_KEY is not configured",
      { transient: false }
    );
  }
  return key;
}

function parseFiniteNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const cleaned = val.replace(/%/g, "").trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function assertNoAlphaVantageError(raw: Record<string, unknown> | null | undefined): void {
  if (!raw || typeof raw !== "object") {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "alpha-vantage",
      "Empty or invalid response from Alpha Vantage"
    );
  }
  if (typeof raw["Note"] === "string") {
    throw new RealtimeProviderError(
      "RATE_LIMITED",
      "alpha-vantage",
      "Alpha Vantage rate limit reached",
      { httpStatus: 429, transient: true }
    );
  }
  if (typeof raw["Information"] === "string") {
    throw new RealtimeProviderError(
      "LICENSING_BLOCKED",
      "alpha-vantage",
      "Alpha Vantage endpoint requires higher plan or entitlement",
      { transient: false }
    );
  }
  if (typeof raw["Error Message"] === "string") {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "alpha-vantage",
      "Invalid Alpha Vantage symbol or request",
      { transient: false }
    );
  }
}

export interface SymbolMatch {
  symbol: string;
  name: string;
  type: string;
  region: string;
  currency: string;
  matchScore: number | null;
}

export async function searchStockSymbols(
  keywords: string,
  maxResults: number,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ keywords: string; matches: SymbolMatch[] }>> {
  const apiKey = getAlphaVantageApiKey();
  const cleanKeywords = typeof keywords === "string" ? keywords.trim().slice(0, 80) : "";
  if (!cleanKeywords) {
    throw new RealtimeProviderError("INVALID_INPUT", "alpha-vantage", "Search keywords required", {
      transient: false,
    });
  }
  const limit = Math.min(10, Math.max(1, Math.floor(maxResults || 5)));
  const cacheKey = buildRealtimeCacheKey("alpha-vantage", "symbol_search", "public", {
    keywords: cleanKeywords.toLowerCase(),
    limit,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache(
    cacheKey,
    SYMBOL_SEARCH_TTL_SECONDS,
    async (signal) => {
      const params = new URLSearchParams({
        function: "SYMBOL_SEARCH",
        keywords: cleanKeywords,
        apikey: apiKey,
      });
      const raw = await executeGuardedProviderGetJson<Record<string, unknown>>({
        policy: PROVIDER_POLICIES["alpha-vantage"],
        operation: "symbol_search",
        url: `https://${ALPHA_VANTAGE_HOST}/query?${params.toString()}`,
        allowedHostnames: [ALPHA_VANTAGE_HOST],
        ctx: { ...ctx, signal },
      });
      assertNoAlphaVantageError(raw);
      const best = Array.isArray(raw.bestMatches) ? raw.bestMatches : [];
      const matches: SymbolMatch[] = [];
      for (const item of best.slice(0, limit)) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const symbol = sanitizeUntrustedText(String(rec["1. symbol"] ?? "")).trim();
        if (!symbol) continue;
        matches.push({
          symbol,
          name: sanitizeUntrustedText(String(rec["2. name"] ?? symbol)).slice(0, 120),
          type: sanitizeUntrustedText(String(rec["3. type"] ?? "Equity")),
          region: sanitizeUntrustedText(String(rec["4. region"] ?? "")),
          currency: sanitizeUntrustedText(String(rec["8. currency"] ?? "")),
          matchScore: parseFiniteNumber(rec["9. matchScore"]),
        });
      }
      return { keywords: cleanKeywords, matches };
    },
    { signal: ctx.signal, providerId: "alpha-vantage" }
  );

  return {
    provider: "alpha-vantage",
    operation: "symbol_search",
    data: value,
    source: { name: "Alpha Vantage", url: "https://www.alphavantage.co/documentation/" },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "reference",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings: [],
  };
}

export interface NormalizedStockQuote {
  symbol: string;
  price: number;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  latestTradingDay: string;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
}

export async function getStockQuote(
  symbol: string,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<NormalizedStockQuote>> {
  const apiKey = getAlphaVantageApiKey();
  const cleanSymbol = typeof symbol === "string" ? symbol.trim().toUpperCase() : "";
  if (!SYMBOL_RE.test(cleanSymbol)) {
    throw new RealtimeProviderError("INVALID_INPUT", "alpha-vantage", "Invalid stock symbol", {
      transient: false,
    });
  }

  const cacheKey = buildRealtimeCacheKey("alpha-vantage", "global_quote", "public", {
    symbol: cleanSymbol,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache<NormalizedStockQuote>(
    cacheKey,
    GLOBAL_QUOTE_TTL_SECONDS,
    async (signal) => {
      const params = new URLSearchParams({
        function: "GLOBAL_QUOTE",
        symbol: cleanSymbol,
        apikey: apiKey,
      });
      const raw = await executeGuardedProviderGetJson<Record<string, unknown>>({
        policy: PROVIDER_POLICIES["alpha-vantage"],
        operation: "global_quote",
        url: `https://${ALPHA_VANTAGE_HOST}/query?${params.toString()}`,
        allowedHostnames: [ALPHA_VANTAGE_HOST],
        ctx: { ...ctx, signal },
      });
      assertNoAlphaVantageError(raw);
      const q = raw["Global Quote"] as Record<string, unknown> | undefined;
      const price = parseFiniteNumber(q?.["05. price"]);
      const latestTradingDay = typeof q?.["07. latest trading day"] === "string"
        ? q["07. latest trading day"]
        : "";
      if (price === null || !latestTradingDay) {
        throw new RealtimeProviderError(
          "INVALID_RESPONSE",
          "alpha-vantage",
          `No quote data returned for symbol ${cleanSymbol}`
        );
      }
      return {
        symbol: sanitizeUntrustedText(String(q?.["01. symbol"] ?? cleanSymbol)),
        price,
        open: parseFiniteNumber(q?.["02. open"]),
        high: parseFiniteNumber(q?.["03. high"]),
        low: parseFiniteNumber(q?.["04. low"]),
        volume: parseFiniteNumber(q?.["06. volume"]),
        latestTradingDay,
        previousClose: parseFiniteNumber(q?.["08. previous close"]),
        change: parseFiniteNumber(q?.["09. change"]),
        changePercent: parseFiniteNumber(q?.["10. change percent"]),
      };
    },
    { signal: ctx.signal, providerId: "alpha-vantage" }
  );

  return {
    provider: "alpha-vantage",
    operation: "global_quote",
    data: value,
    source: { name: "Alpha Vantage", url: "https://www.alphavantage.co/documentation/" },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "reference",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings: [
      "Alpha Vantage default GLOBAL_QUOTE reflects end-of-day/reference market data unless real-time entitlements are enabled.",
    ],
  };
}

export interface DailyBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface DailyHistoryData {
  symbol: string;
  bars: DailyBar[];
  summary: {
    latestClose: number;
    earliestClose: number;
    absoluteChange: number;
    percentChange: number;
    periodHigh: number;
    periodLow: number;
  };
}

export async function getStockDailyHistory(
  symbol: string,
  days: number,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<DailyHistoryData>> {
  const apiKey = getAlphaVantageApiKey();
  const cleanSymbol = typeof symbol === "string" ? symbol.trim().toUpperCase() : "";
  if (!SYMBOL_RE.test(cleanSymbol)) {
    throw new RealtimeProviderError("INVALID_INPUT", "alpha-vantage", "Invalid stock symbol", {
      transient: false,
    });
  }
  const limit = Math.min(30, Math.max(2, Math.floor(days || 10)));
  const cacheKey = buildRealtimeCacheKey("alpha-vantage", "time_series_daily", "public", {
    symbol: cleanSymbol,
    limit,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache<DailyHistoryData>(
    cacheKey,
    DAILY_HISTORY_TTL_SECONDS,
    async (signal) => {
      const params = new URLSearchParams({
        function: "TIME_SERIES_DAILY",
        symbol: cleanSymbol,
        outputsize: "compact",
        apikey: apiKey,
      });
      const raw = await executeGuardedProviderGetJson<Record<string, unknown>>({
        policy: PROVIDER_POLICIES["alpha-vantage"],
        operation: "time_series_daily",
        url: `https://${ALPHA_VANTAGE_HOST}/query?${params.toString()}`,
        allowedHostnames: [ALPHA_VANTAGE_HOST],
        ctx: { ...ctx, signal },
      });
      assertNoAlphaVantageError(raw);
      const series = raw["Time Series (Daily)"] as Record<string, Record<string, unknown>> | undefined;
      if (!series || typeof series !== "object") {
        throw new RealtimeProviderError(
          "INVALID_RESPONSE",
          "alpha-vantage",
          `No daily time-series data returned for ${cleanSymbol}`
        );
      }

      const bars: DailyBar[] = [];
      for (const date of Object.keys(series).sort().reverse().slice(0, limit)) {
        const row = series[date];
        const open = parseFiniteNumber(row?.["1. open"]);
        const high = parseFiniteNumber(row?.["2. high"]);
        const low = parseFiniteNumber(row?.["3. low"]);
        const close = parseFiniteNumber(row?.["4. close"]);
        if (open === null || high === null || low === null || close === null) continue;
        bars.push({
          date,
          open,
          high,
          low,
          close,
          volume: parseFiniteNumber(row?.["5. volume"]),
        });
      }

      if (bars.length === 0) {
        throw new RealtimeProviderError(
          "INVALID_RESPONSE",
          "alpha-vantage",
          `No valid OHLCV bars for ${cleanSymbol}`
        );
      }

      const latestClose = bars[0].close;
      const earliestClose = bars[bars.length - 1].close;
      const absoluteChange = Number((latestClose - earliestClose).toFixed(4));
      const percentChange =
        earliestClose !== 0
          ? Number((((latestClose - earliestClose) / earliestClose) * 100).toFixed(2))
          : 0;
      const periodHigh = Math.max(...bars.map((b) => b.high));
      const periodLow = Math.min(...bars.map((b) => b.low));

      return {
        symbol: cleanSymbol,
        bars,
        summary: {
          latestClose,
          earliestClose,
          absoluteChange,
          percentChange,
          periodHigh,
          periodLow,
        },
      };
    },
    { signal: ctx.signal, providerId: "alpha-vantage" }
  );

  return {
    provider: "alpha-vantage",
    operation: "time_series_daily",
    data: value,
    source: { name: "Alpha Vantage", url: "https://www.alphavantage.co/documentation/" },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "reference",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings: [
      "Historical daily OHLCV reference data; not an investment recommendation.",
    ],
  };
}
