import { describe, expect, it } from "bun:test";
import { getRegisteredChatTools, REGISTERED_TOOL_NAMES } from "@/features/tools/utils/tool-registry";
import {
  buildShareableLocationPayload,
  compareRouteAlternatives,
  deleteOwnedSavedPlace,
  filterAndRankNearbyPlaces,
  getOwnedSavedPlaces,
  reorderTripStops,
  summarizePlaceIntelligence,
} from "@/features/maps/utils/phase6-intelligence";

describe("Phase 6 — Maps & Intelligence Features (6.9–6.16)", () => {
  it("6.9: filters by category/radius and ranks by distance without inventing missing fields", () => {
    const ranked = filterAndRankNearbyPlaces(
      [
        { id: "1", name: "Far Cafe", category: "cafe", distanceMeters: 4000 },
        { id: "2", name: "Near Cafe", category: "cafe", distanceMeters: 300 },
        { id: "3", name: "Park", category: "park", distanceMeters: 100 },
      ],
      { category: "cafe", maxDistanceMeters: 5000 }
    );
    expect(ranked.map((r) => r.id)).toEqual(["2", "1"]);
    expect(ranked[0].rating).toBeUndefined();
  });

  it("6.10: compares shortest vs fastest routes and distinguishes estimated vs verified traffic", () => {
    const cmp = compareRouteAlternatives([
      { id: "r1", label: "Highway", distanceMeters: 12000, durationSeconds: 600 },
      { id: "r2", label: "City", distanceMeters: 8000, durationSeconds: 900 },
    ]);
    expect(cmp.shortestId).toBe("r2");
    expect(cmp.fastestId).toBe("r1");
    expect(cmp.trafficNote).toContain("Estimated duration only");
  });

  it("6.11: reorders trip stops cleanly", () => {
    const stops = [
      { id: "a", name: "Stop A", latitude: 28.6, longitude: 77.2 },
      { id: "b", name: "Stop B", latitude: 28.61, longitude: 77.21 },
      { id: "c", name: "Stop C", latitude: 28.62, longitude: 77.22 },
    ];
    expect(reorderTripStops(stops, 0, 2).map((s) => s.id)).toEqual(["b", "c", "a"]);
  });

  it("6.12 & 6.13: enforces saved-place ownership and builds minimal shareable payloads", () => {
    const records = [
      { id: "p1", userId: "u1", collection: "Home", name: "My Home" },
      { id: "p2", userId: "u2", collection: "Work", name: "Other Work" },
    ];
    expect(getOwnedSavedPlaces(records, "u1")).toHaveLength(1);
    expect(deleteOwnedSavedPlace(records, "u1", "p2").deleted).toBe(false);
    expect(deleteOwnedSavedPlace(records, "u1", "p1").deleted).toBe(true);

    const share = buildShareableLocationPayload({
      title: "India Gate",
      placeId: "ola-123",
    });
    expect(share).toEqual({ title: "India Gate", placeId: "ola-123" });
    expect(share).not.toHaveProperty("collection");
  });

  it("6.15: flags missing provider fields instead of fabricating them", () => {
    const summary = summarizePlaceIntelligence({ name: "Coffee House", rating: 4.3 });
    expect(summary.rating).toBe(4.3);
    expect(summary.missingFields).toEqual(["openingHours", "phone"]);
  });

  it("registers plan_trip and compare_places in getRegisteredChatTools and enforces auth", async () => {
    expect(REGISTERED_TOOL_NAMES).toContain("plan_trip");
    expect(REGISTERED_TOOL_NAMES).toContain("compare_places");
    const unauthTools = getRegisteredChatTools();
    const res = await unauthTools.plan_trip.execute!(
      {
        stops: [
          { id: "a", name: "A", latitude: 28.6, longitude: 77.2 },
          { id: "b", name: "B", latitude: 28.61, longitude: 77.21 },
        ],
      },
      { toolCallId: "tc-unauth", messages: [], context: {} as never }
    );
    expect(res).toMatchObject({ error: "Authentication required", doNotFabricate: true });

    const authTools = getRegisteredChatTools({ userId: "u1" });
    const cmp = await authTools.compare_places.execute!(
      { places: [{ name: "Place A", rating: 4.5 }, { name: "Place B" }] },
      { toolCallId: "tc-cmp", messages: [], context: {} as never }
    );
    expect(cmp).toMatchObject({
      provider: "ola-maps",
      operation: "place_intelligence",
      data: {
        comparisons: [
          { name: "Place A", rating: 4.5, missingFields: ["openingHours", "phone"] },
          { name: "Place B", rating: null, missingFields: ["rating", "openingHours", "phone"] },
        ],
      },
    });
  });
});
