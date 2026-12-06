export interface NearbyCandidate {
  id: string;
  name: string;
  category?: string | null;
  distanceMeters?: number | null;
  rating?: number | null;
  openNow?: boolean | null;
}

/** 6.9: Filters and ranks nearby places without inventing missing ratings or distances. */
export function filterAndRankNearbyPlaces(
  places: NearbyCandidate[],
  options: { category?: string; maxDistanceMeters?: number }
): NearbyCandidate[] {
  const maxDist = Math.min(50_000, Math.max(100, options.maxDistanceMeters ?? 5_000));
  const cat = options.category?.trim().toLowerCase();

  return places
    .filter((p) => {
      if (typeof p.distanceMeters === "number" && p.distanceMeters > maxDist) return false;
      if (cat && !(p.category ?? "").toLowerCase().includes(cat)) return false;
      return true;
    })
    .sort((a, b) => {
      const da = typeof a.distanceMeters === "number" ? a.distanceMeters : Number.MAX_SAFE_INTEGER;
      const db = typeof b.distanceMeters === "number" ? b.distanceMeters : Number.MAX_SAFE_INTEGER;
      return da - db;
    });
}

export interface RouteAlternativeSummary {
  id: string;
  label: string;
  distanceMeters: number;
  durationSeconds: number;
  trafficVerified?: boolean;
}

/** 6.10: Compares route alternatives to identify shortest vs fastest using actual data. */
export function compareRouteAlternatives(routes: RouteAlternativeSummary[]): {
  shortestId: string | null;
  fastestId: string | null;
  trafficNote: string;
} {
  if (routes.length === 0) {
    return { shortestId: null, fastestId: null, trafficNote: "No routes available." };
  }
  const shortest = [...routes].sort((a, b) => a.distanceMeters - b.distanceMeters)[0];
  const fastest = [...routes].sort((a, b) => a.durationSeconds - b.durationSeconds)[0];
  const anyVerified = routes.some((r) => r.trafficVerified === true);
  return {
    shortestId: shortest.id,
    fastestId: fastest.id,
    trafficNote: anyVerified
      ? "Includes provider traffic-adjusted duration."
      : "Estimated duration only; live traffic is not verified.",
  };
}

export interface TripStop {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

/** 6.11: Reorders trip stops cleanly without inventing travel times or prices. */
export function reorderTripStops(stops: TripStop[], fromIndex: number, toIndex: number): TripStop[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= stops.length ||
    toIndex >= stops.length ||
    fromIndex === toIndex
  ) {
    return [...stops];
  }
  const next = [...stops];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export interface SavedPlaceRecord {
  id: string;
  userId: string;
  collection: string;
  name: string;
  placeId?: string | null;
}

/** 6.12: Owner-scoped saved place accessors. */
export function getOwnedSavedPlaces(records: SavedPlaceRecord[], userId: string, collection?: string) {
  return records.filter(
    (r) => r.userId === userId && (!collection || r.collection.toLowerCase() === collection.toLowerCase())
  );
}

export function deleteOwnedSavedPlace(
  records: SavedPlaceRecord[],
  userId: string,
  id: string
): { deleted: boolean; remaining: SavedPlaceRecord[] } {
  const target = records.find((r) => r.id === id);
  if (!target || target.userId !== userId) {
    return { deleted: false, remaining: records };
  }
  return { deleted: true, remaining: records.filter((r) => r.id !== id) };
}

/** 6.13: Builds a minimal shareable payload without exposing private collections or device coords. */
export function buildShareableLocationPayload(input: {
  title: string;
  placeId?: string;
  latitude?: number;
  longitude?: number;
  expiresAt?: string;
}) {
  return {
    title: input.title.trim().slice(0, 120),
    ...(input.placeId ? { placeId: input.placeId } : {}),
    ...(typeof input.latitude === "number" && typeof input.longitude === "number"
      ? { latitude: input.latitude, longitude: input.longitude }
      : {}),
    ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
  };
}

/** 6.15: Summarizes provider-returned place fields and flags missing data explicitly. */
export function summarizePlaceIntelligence(place: {
  name: string;
  rating?: number | null;
  openingHours?: string | null;
  phone?: string | null;
}) {
  const missing: string[] = [];
  if (typeof place.rating !== "number") missing.push("rating");
  if (!place.openingHours) missing.push("openingHours");
  if (!place.phone) missing.push("phone");
  return {
    name: place.name,
    rating: typeof place.rating === "number" ? place.rating : null,
    openingHours: place.openingHours ?? null,
    phone: place.phone ?? null,
    missingFields: missing,
  };
}
