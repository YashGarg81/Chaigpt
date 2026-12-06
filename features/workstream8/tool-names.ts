/**
 * Client-safe list of registered chat tool names for Workstream 8 UI selection.
 * Server-side validation in assistant-validation.ts still checks against REGISTERED_TOOL_NAMES.
 */
export const WORKSTREAM8_SELECTABLE_TOOLS = [
  "web_search",
  "deep_research",
  "analyze_code",
  "get_weather",
  "geocode_weather_location",
  "convert_currency",
  "get_stock_quote",
  "search_stock_symbols",
  "search_places",
  "nearby_places",
  "get_current_location",
] as const;
