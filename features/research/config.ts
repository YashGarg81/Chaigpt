import { z } from "zod";

export const RESEARCH_DEPTHS = {
  quick: { maxSearches: 3, maxSources: 6, maxIterations: 1, maxWallClockMs: 20_000 },
  standard: { maxSearches: 6, maxSources: 12, maxIterations: 2, maxWallClockMs: 45_000 },
  deep: { maxSearches: 12, maxSources: 24, maxIterations: 3, maxWallClockMs: 90_000 },
} as const;

export const researchDepthSchema = z.enum(["quick", "standard", "deep"]);
export type ResearchDepth = z.infer<typeof researchDepthSchema>;

export function getResearchLimits(depth: ResearchDepth = "standard") {
  return RESEARCH_DEPTHS[depth];
}
