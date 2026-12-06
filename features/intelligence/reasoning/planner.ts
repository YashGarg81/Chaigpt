/**
 * Phase 7.1 — Advanced AI Reasoning Engine
 * Planner: decomposes complex user objectives into subtasks and selects tools
 * from the existing registered tool registry.
 */

import type { ReasoningDepth, ReasoningPlan, ReasoningStep } from "./types";

/**
 * Tool names that are safe to auto-select during reasoning.
 * These are drawn from the single existing registry (REGISTERED_TOOL_NAMES).
 * Any tool not listed here requires explicit model reasoning rather than
 * automatic planning.
 */
const AUTO_SELECTABLE_TOOLS = new Set([
  "web_search",
  "geocode_weather_location",
  "get_weather",
  "convert_currency",
  "search_places",
  "nearby_places",
  "get_current_location",
  "geocode_location",
  "reverse_geocode",
  "get_place_details",
  "get_directions",
  "get_distance_matrix",
  "get_route_optimization",
  "plan_trip",
  "search_stock_symbols",
  "get_stock_quote",
  "get_stock_daily_history",
  "analyze_csv",
  "analyze_code",
  "get_cricket_matches",
  "get_cricket_scorecard",
]);

const MAX_STEPS_BY_DEPTH: Record<ReasoningDepth, number> = {
  quick: 3,
  standard: 6,
  deep: 10,
};

/**
 * Heuristic keyword hints used only to suggest candidate tools. The model
 * retains full authority over final tool selection; these hints never force a
 * tool call.
 */
const TOOL_HINTS: Array<{ test: RegExp; tools: string[] }> = [
  { test: /\b(weather|forecast|temperature|rain)\b/i, tools: ["geocode_weather_location", "get_weather"] },
  { test: /\b(convert|currency|exchange rate|usd|inr|eur)\b/i, tools: ["convert_currency"] },
  { test: /\b(stock|share price|ticker|quote)\b/i, tools: ["search_stock_symbols", "get_stock_quote"] },
  { test: /\b(near me|nearby|restaurants in|cafes in|hotels in)\b/i, tools: ["nearby_places", "search_places"] },
  { test: /\b(directions|route to|how far|distance between|travel to)\b/i, tools: ["geocode_location", "get_directions"] },
  { test: /\b(latest|current|today|news|search)\b/i, tools: ["web_search"] },
  { test: /\b(csv|spreadsheet|analyze csv)\b/i, tools: ["analyze_csv"] },
  { test: /\b(analy[sz]e|review|inspect)\s+(this\s+)?(code|snippet)\b/i, tools: ["analyze_code"] },
  { test: /\b(cricket|match|scorecard)\b/i, tools: ["get_cricket_matches", "get_cricket_scorecard"] },
];

export interface PlanInput {
  userText: string;
  depth: ReasoningDepth;
  conversationId?: string;
}

/**
 * Decomposes a user objective into a structured reasoning plan.
 *
 * The planner is intentionally deterministic and conservative: it breaks the
 * objective into ordered subtasks, flags when essential information is missing,
 * and assigns a confidence score. It does not execute anything — execution is
 * handled by the executor, which calls the existing registered tools.
 */
export function createReasoningPlan(input: PlanInput): ReasoningPlan {
  const { userText, depth } = input;
  const maxSteps = MAX_STEPS_BY_DEPTH[depth];
  const trimmed = userText.trim();

  const steps: ReasoningStep[] = [];
  let requiredClarification: string | undefined;
  let confidence = 0.8;

  // Detect whether the request is a simple single-turn question (quick depth).
  const isSimple =
    depth === "quick" ||
    /^(what|who|where|when|is|are|can|could|would|do|does|did)\b/i.test(trimmed) &&
    trimmed.split(".").length === 1 &&
    trimmed.length < 120;

  // Suggest candidate tools based on keyword hints.
  const suggestedTools = new Set<string>();
  for (const { test, tools } of TOOL_HINTS) {
    if (test.test(trimmed)) {
      for (const t of tools) {
        if (AUTO_SELECTABLE_TOOLS.has(t)) suggestedTools.add(t);
      }
    }
  }

  if (isSimple && suggestedTools.size === 0) {
    // Simple knowledge question — single assistant step, no tools.
    steps.push({
      id: "step-1",
      title: "Answer user question",
      description: "Respond directly using general knowledge.",
      dependsOn: [],
      status: "pending",
      validated: false,
      confidence: 0.85,
    });
    confidence = 0.9;
  } else {
    // Multi-step objective: decompose into ordered subtasks.
    const stepList = buildStepList(trimmed, suggestedTools, maxSteps);
    steps.push(...stepList);

    // Detect missing essential information.
    const missing = detectMissingInfo(trimmed, stepList);
    if (missing.length > 0) {
      requiredClarification = missing.join(" ");
      confidence = 0.5;
    }

    confidence = Math.max(0.4, Math.min(0.9, confidence));
  }

  return {
    objective: trimmed,
    depth,
    steps,
    requiredClarification,
    confidence,
  };
}

/**
 * Builds an ordered list of reasoning steps for a complex objective.
 */
function buildStepList(
  userText: string,
  suggestedTools: Set<string>,
  maxSteps: number
): ReasoningStep[] {
  const steps: ReasoningStep[] = [];
  let stepIndex = 0;

  const addStep = (title: string, description: string, tool?: string, toolInput?: Record<string, unknown>) => {
    if (steps.length >= maxSteps) return;
    stepIndex += 1;
    steps.push({
      id: `step-${stepIndex}`,
      title,
      description,
      ...(tool ? { tool, toolInput } : {}),
      dependsOn: steps.length > 0 ? [`step-${steps.length}`] : [],
      status: "pending",
      validated: false,
      confidence: 0.7,
    });
  };

  const hasLocationTool = suggestedTools.has("geocode_location") || suggestedTools.has("get_current_location");
  const hasDirections = suggestedTools.has("get_directions");
  const hasWeather = suggestedTools.has("get_weather") || suggestedTools.has("geocode_weather_location");
  const hasSearch = suggestedTools.has("web_search");
  const hasCurrency = suggestedTools.has("convert_currency");
  const hasFinance = suggestedTools.has("search_stock_symbols") || suggestedTools.has("get_stock_quote");
  const hasTrip = suggestedTools.has("plan_trip");
  const hasPlaces = suggestedTools.has("search_places") || suggestedTools.has("nearby_places");
  const hasCode = suggestedTools.has("analyze_code");

  // Step 1: Clarify / gather prerequisites (location for maps/weather).
  if (hasLocationTool && /near me|my location|current location/i.test(userText)) {
    addStep(
      "Resolve current location",
      "Obtain the user's current device location before issuing place/weather requests.",
      "get_current_location"
    );
  }

  // Step 2: Resolve named places/addresses to coordinates when needed.
  if ((hasDirections || hasWeather || hasPlaces) && /(in|at|to|from)\s+[A-Z]/i.test(userText)) {
    addStep(
      "Geocode named location",
      "Convert any named place or address into latitude/longitude coordinates.",
      "geocode_location"
    );
  }

  // Core domain step.
  if (hasTrip) {
    addStep(
      "Plan trip itinerary",
      "Validate stops and compute an optimized route with confirmed legs.",
      "plan_trip"
    );
  } else if (hasDirections) {
    addStep(
      "Get directions",
      "Compute route, distance, duration, and turn-by-turn steps between origin and destination.",
      "get_directions"
    );
  } else if (hasWeather) {
    addStep(
      "Look up weather",
      "Retrieve current weather and forecast for the resolved coordinates.",
      "get_weather"
    );
  } else if (hasCurrency) {
    addStep(
      "Convert currency",
      "Fetch the exchange rate and compute the converted amount.",
      "convert_currency"
    );
  } else if (hasFinance) {
    addStep(
      "Look up finance data",
      "Search for a symbol and fetch the latest quote/history.",
      "search_stock_symbols"
    );
  } else if (hasSearch) {
    addStep(
      "Search the web",
      "Run one or more web searches and collect verifiable sources.",
      "web_search"
    );
  } else if (hasPlaces) {
    addStep(
      "Search for places",
      "Find places matching the query using Ola Maps.",
      "search_places"
    );
  } else if (hasCode) {
    const code = userText.replace(/^.*?\b(?:analy[sz]e|review|inspect)\s+(?:this\s+)?(?:code|snippet)\s*[:\-]?\s*/i, "").trim() || userText;
    addStep("Analyze code", "Perform a read-only static analysis of the supplied code or snippet.", "analyze_code", { code: code.slice(0, 20_000) });
  }

  // Step: validate / synthesize findings.
  if (steps.length > 1 && steps.length < maxSteps) {
    addStep(
      "Validate and synthesize findings",
      "Cross-check intermediate results for contradictions and produce a coherent answer.",
      undefined
    );
  }

  return steps;
}

/**
 * Detects essential information that is missing before the plan can execute.
 * Returns human-readable clarification prompts.
 */
function detectMissingInfo(userText: string, steps: ReasoningStep[]): string[] {
  const missing: string[] = [];
  const lower = userText.toLowerCase();

  const needsLocation =
    /weather|forecast|near me|nearby|directions|route to|distance/i.test(lower) &&
    !/latitude|longitude|coordinates|current location/i.test(lower);

  if (needsLocation && !steps.some((s) => s.tool === "get_current_location" || s.tool === "geocode_location")) {
    missing.push(
      "Please specify a city or area (or share your current location) so I can look this up."
    );
  }

  const needsTripStops =
    /trip|itinerary|multi.stop|plan my/i.test(lower) &&
    !/stop|destination|from|to/i.test(lower);

  if (needsTripStops) {
    missing.push("Please list the places you want to visit (at least two stops).");
  }

  const needsCurrency =
    /convert|currency/i.test(lower) && !/\b[A-Z]{3}\b/.test(userText);

  if (needsCurrency) {
    missing.push("Please specify the currencies and amount (e.g., 'convert 100 USD to INR').");
  }

  return missing;
}
