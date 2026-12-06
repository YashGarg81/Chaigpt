export type RealtimeIntentCategory =
  | "weather"
  | "currency"
  | "finance"
  | "web_search"
  | "location"
  | "time";

export interface IntentDetectionResult {
  needsRealtime: boolean;
  categories: RealtimeIntentCategory[];
  suggestedTools: string[];
  isGeneralKnowledge: boolean;
}

const WEATHER_RE = /\b(weather|temperature|forecast|rain|humidity|wind|climate\s+today)\b/i;
const CURRENCY_RE = /\b(convert|exchange\s+rate|usd|eur|inr|gbp|jpy|currency|forex)\b/i;
const FINANCE_RE = /\b(stock|share\s+price|ticker|quote|ohlcv|nasdaq|nyse|bse|nse|ibm|aapl|reliance)\b/i;
const LOCATION_RE =
  /\b(near\s+me|nearby|closest|directions?\s+to|route\s+to|how\s+far|map\s+of|travel\s+to|distance\s+between|geocode|reverse\s+geocode|places?\s+in|restaurants?\s+in|cafes?\s+in|hotels?\s+in|where\s+am\s+i|my\s+(?:current\s+)?location|locate\s+me)\b/i;
const TIME_RE = /\b(current\s+(?:date|time|day|timezone)|what(?:'s| is)\s+(?:the\s+)?(?:date|time)|what\s+time\s+is\s+it|today's\s+date|right\s+now)\b/i;
const WEB_SEARCH_RE = /\b(latest|current|today|news|recent|2026|release|warning|warnings|search)\b/i;

/**
 * Lightweight, advisory hybrid intent detector.
 * Identifies likely real-time categories without forcing tool calls or replacing model reasoning.
 */
export function detectRealtimeIntent(message: string): IntentDetectionResult {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) {
    return { needsRealtime: false, categories: [], suggestedTools: [], isGeneralKnowledge: true };
  }

  const categories: RealtimeIntentCategory[] = [];
  const suggestedTools: string[] = [];

  if (WEATHER_RE.test(text)) {
    categories.push("weather");
    suggestedTools.push("geocode_weather_location", "get_weather");
  }
  if (CURRENCY_RE.test(text)) {
    categories.push("currency");
    suggestedTools.push("convert_currency");
  }
  if (FINANCE_RE.test(text)) {
    categories.push("finance");
    suggestedTools.push("search_stock_symbols", "get_stock_quote", "get_stock_daily_history");
  }
  if (LOCATION_RE.test(text)) {
    categories.push("location");
    if (/\b(where\s+am\s+i|my\s+(?:current\s+)?location|locate\s+me)\b/i.test(text)) {
      suggestedTools.push("get_current_location");
    } else if (/\b(directions?\s+to|route\s+to|how\s+far|travel\s+to)\b/i.test(text)) {
      suggestedTools.push("geocode_location", "get_directions");
    } else if (/\b(distance\s+between)\b/i.test(text)) {
      suggestedTools.push("get_distance_matrix");
    } else if (/\b(near\s+me|nearby|closest)\b/i.test(text)) {
      suggestedTools.push("nearby_places", "search_places");
    } else {
      suggestedTools.push("search_places", "geocode_location");
    }
  }
  if (TIME_RE.test(text)) {
    categories.push("time");
    suggestedTools.push("get_current_time");
  }
  if (WEB_SEARCH_RE.test(text) || categories.length === 0 && /\b(who\s+won|price\s+of|what\s+happened)\b/i.test(text)) {
    categories.push("web_search");
    suggestedTools.push("web_search");
  }

  return {
    needsRealtime: categories.length > 0,
    categories,
    suggestedTools,
    isGeneralKnowledge: categories.length === 0,
  };
}
