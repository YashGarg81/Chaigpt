"use client";

import Link from "next/link";
import { useState } from "react";
import { OlaMapsWebSdkComponent } from "./ola-maps-sdk/ola-maps-web-sdk-component";
import { MapsVoiceAssistant } from "./maps-voice-assistant";
import { SavedAndSharePanel } from "./saved-and-share-panel";
import { requestCurrentBrowserLocation } from "../utils/user-location";
import { filterAndRankNearbyPlaces } from "../utils/phase6-intelligence";

interface PlaceSuggestion {
  placeId: string;
  name: string;
  address: string;
  category?: string | null;
  distanceMeters?: number | null;
  latitude: number | null;
  longitude: number | null;
}

interface SelectedPlace {
  placeId: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
}

type TravelMode = "driving" | "walking" | "bike";

type JsonRecord = Record<string, unknown>;

function isTravelMode(value: string): value is TravelMode {
  return value === "driving" || value === "walking" || value === "bike";
}

function isJsonRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readMapsResponse(response: Response): Promise<JsonRecord> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The maps service returned an invalid response.");
  }
  if (!isJsonRecord(payload)) {
    throw new Error("The maps service returned an invalid response.");
  }
  return payload;
}

function isRouteCoordinate(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "number" &&
    Number.isFinite(value[0]) &&
    value[0] >= -180 &&
    value[0] <= 180 &&
    typeof value[1] === "number" &&
    Number.isFinite(value[1]) &&
    value[1] >= -90 &&
    value[1] <= 90
  );
}

async function readDeviceOrigin() {
  const { latitude, longitude, accuracyMeters } =
    await requestCurrentBrowserLocation(true);
  const accuracy = accuracyMeters === undefined ? "" : ` (±${Math.round(accuracyMeters)} m)`;
  return { latitude, longitude, label: `My current location${accuracy}` };
}

export function OlaMapsExplorer() {
  const [query, setQuery] = useState("");
  const [originQuery, setOriginQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [selected, setSelected] = useState<SelectedPlace | null>(null);
  const [routeOrigin, setRouteOrigin] = useState<{
    latitude: number;
    longitude: number;
    label: string;
  } | null>(null);
  const [routeInfo, setRouteInfo] = useState<{
    distanceMeters: number;
    durationSeconds: number;
    routeCoordinates: Array<[number, number]>;
    mode: TravelMode;
  } | null>(null);
  const [zoom, setZoom] = useState(2);
  const [travelMode, setTravelMode] = useState<TravelMode>("driving");
  // Real device location, captured on demand. Preferred over the typed origin.
  const [useDeviceOrigin, setUseDeviceOrigin] = useState(false);
  const [locating, setLocating] = useState(false);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);

  async function handleUseMyLocation() {
    setLocating(true);
    setError(null);
    try {
      const origin = await readDeviceOrigin();
      setUseDeviceOrigin(true);
      setRouteInfo(null);
      setRouteOrigin(origin);
      setZoom(14);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to get your current location."
      );
    } finally {
      setLocating(false);
    }
  }

  async function resolveOrigin() {
    if (useDeviceOrigin) return readDeviceOrigin();

    const query = originQuery.trim();
    if (!query) throw new Error("Enter an origin location or use your current location.");

    const res = await fetch("/api/maps", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "geocode", query }),
    });
    const json = await readMapsResponse(res);
    if (!res.ok) {
      throw new Error(
        typeof json.error === "string" ? json.error : "Origin lookup failed"
      );
    }

    const data = isJsonRecord(json.data) ? json.data : null;
    const latitude = data?.latitude;
    const longitude = data?.longitude;
    if (
      typeof latitude !== "number" ||
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      typeof longitude !== "number" ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new Error("No valid coordinates found for the origin.");
    }

    return {
      latitude,
      longitude,
      label:
        typeof data?.formattedAddress === "string"
          ? data.formattedAddress
          : query,
    };
  }

  async function handleSearch(e: React.FormEvent, overrideQuery?: string) {
    e.preventDefault();
    const effectiveQuery = (overrideQuery ?? query).trim();
    if (!effectiveQuery) {
      setError("Enter a place or landmark to search.");
      return;
    }
    setLoading(true);
    setError(null);
    setSuggestions([]);
    setSelected(null);
    setRouteInfo(null);
    setRouteOrigin(null);
    try {
      const res = await fetch("/api/maps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "autocomplete", query: effectiveQuery }),
      });
      const json = await readMapsResponse(res);
      if (!res.ok) {
        throw new Error(
          typeof json.error === "string" ? json.error : "Search failed"
        );
      }
      const data = isJsonRecord(json.data) ? json.data : null;
      const items = Array.isArray(data?.suggestions) ? data.suggestions : [];
      setSuggestions(
        items.flatMap((item): PlaceSuggestion[] => {
          if (!isJsonRecord(item)) return [];
          if (
            typeof item.placeId !== "string" ||
            typeof item.description !== "string"
          ) {
            return [];
          }
          return [{
            placeId: item.placeId,
            name: item.description,
            address: "",
            latitude: null,
            longitude: null,
          }];
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleSelect(placeId: string) {
    setLoading(true);
    setError(null);
    setRouteInfo(null);
    setRouteOrigin(null);
    try {
      const res = await fetch("/api/maps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "details", placeId }),
      });
      const json = await readMapsResponse(res);
      if (!res.ok) {
        throw new Error(
          typeof json.error === "string" ? json.error : "Details lookup failed"
        );
      }
      if (
        !isJsonRecord(json.data) ||
        typeof json.data.placeId !== "string" ||
        typeof json.data.name !== "string" ||
        typeof json.data.address !== "string"
      ) {
        throw new Error("The maps service returned invalid place details.");
      }
      const latitude =
        typeof json.data.latitude === "number" &&
        Number.isFinite(json.data.latitude) &&
        json.data.latitude >= -90 &&
        json.data.latitude <= 90
          ? json.data.latitude
          : null;
      const longitude =
        typeof json.data.longitude === "number" &&
        Number.isFinite(json.data.longitude) &&
        json.data.longitude >= -180 &&
        json.data.longitude <= 180
          ? json.data.longitude
          : null;
      setSelected({
        placeId: json.data.placeId,
        name: json.data.name,
        address: json.data.address,
        latitude: latitude !== null && longitude !== null ? latitude : null,
        longitude: latitude !== null && longitude !== null ? longitude : null,
      });
      setZoom(12);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Details lookup failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleNearby() {
    setLoading(true);
    setError(null);
    setSuggestions([]);
    setSelected(null);
    setRouteInfo(null);
    setRouteOrigin(null);
    try {
      const origin = await resolveOrigin();
      setRouteOrigin(origin);
      const res = await fetch("/api/maps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "nearby",
          latitude: origin.latitude,
          longitude: origin.longitude,
        }),
      });
      const json = await readMapsResponse(res);
      if (!res.ok) {
        throw new Error(
          typeof json.error === "string" ? json.error : "Nearby search failed"
        );
      }
      const data = isJsonRecord(json.data) ? json.data : null;
      const places = Array.isArray(data?.places) ? data.places : [];
      const ranked = filterAndRankNearbyPlaces(
        places.map((place): { id: string; name: string; category?: string | null; distanceMeters?: number | null } => ({
          id: place.placeId,
          name: place.name,
          category: Array.isArray(place.types) && place.types.length > 0 ? place.types[0] : undefined,
          distanceMeters: typeof place.distanceMeters === "number" ? place.distanceMeters : null,
        })),
        { maxDistanceMeters: undefined }
      );
      setSuggestions(
        ranked.map((place) => {
          const match = places.find((p) => p.placeId === place.id);
          return {
            placeId: place.id,
            name: place.name,
            address: match?.address ?? "",
            category: match?.types && match.types.length > 0 ? match.types[0] : null,
            distanceMeters: place.distanceMeters ?? null,
            latitude: match?.latitude ?? null,
            longitude: match?.longitude ?? null,
          };
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nearby search failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleDirections() {
    if (selected?.latitude == null || selected.longitude == null) return;
    setLoading(true);
    setError(null);
    setRouteInfo(null);
    setRouteOrigin(null);
    try {
      const origin = await resolveOrigin();
      const res = await fetch("/api/maps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "directions",
          originLat: origin.latitude,
          originLng: origin.longitude,
          destLat: selected.latitude,
          destLng: selected.longitude,
          mode: travelMode,
        }),
      });
      const json = await readMapsResponse(res);
      if (!res.ok) {
        throw new Error(
          typeof json.error === "string" ? json.error : "Directions failed"
        );
      }
      const route = isJsonRecord(json.data) ? json.data : null;
      if (
        !route ||
        typeof route.distanceMeters !== "number" ||
        !Number.isFinite(route.distanceMeters) ||
        route.distanceMeters < 0 ||
        typeof route.durationSeconds !== "number" ||
        !Number.isFinite(route.durationSeconds) ||
        route.durationSeconds < 0 ||
        !Array.isArray(route.routeCoordinates) ||
        route.routeCoordinates.length < 2 ||
        !route.routeCoordinates.every(isRouteCoordinate)
      ) {
        throw new Error("The maps provider did not return valid route geometry.");
      }

      setRouteOrigin(origin);
      setRouteInfo({
        distanceMeters: route.distanceMeters,
        durationSeconds: route.durationSeconds,
        routeCoordinates: route.routeCoordinates,
        mode: travelMode,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Directions failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Ola Maps Explorer</h1>
          <p className="text-sm text-muted-foreground">
            Powered exclusively by Ola Maps (server-side authenticated).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/" className="rounded border px-3 py-1 text-sm hover:bg-muted">
            Back to Chat
          </Link>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(4, z - 1))}
            className="rounded border px-3 py-1 text-sm"
          >
            Zoom -
          </button>
          <span className="text-sm">Zoom {zoom}</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(18, z + 1))}
            className="rounded border px-3 py-1 text-sm"
          >
            Zoom +
          </button>
          <button
            type="button"
            onClick={() => {
              setFullscreenError(null);
              (async () => {
                try {
                  if (document.fullscreenElement) {
                    await document.exitFullscreen?.();
                  } else {
                    await document.documentElement.requestFullscreen?.();
                  }
                } catch (err) {
                  setFullscreenError(
                    err instanceof Error
                      ? err.message
                      : "Fullscreen was rejected by the browser or is not supported on this device."
                  );
                }
              })();
            }}
            className="rounded border px-3 py-1 text-sm"
          >
            Fullscreen
          </button>
        </div>
      </div>

      <form onSubmit={handleSearch} className="flex gap-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search places or landmarks..."
          aria-label="Search places or landmarks"
          className="flex-1 rounded border bg-background px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={loading || locating}
          className="rounded bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {loading ? "Searching..." : "Search"}
        </button>
        <button
          type="button"
          disabled={loading || locating}
          onClick={handleNearby}
          className="rounded border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
        >
          Nearby
        </button>
        <button
          type="button"
          disabled={loading || locating}
          onClick={() => void handleUseMyLocation()}
          title="Fetch your real, current device location"
          className="rounded border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
        >
          {locating ? "Locating..." : "Use my location"}
        </button>
      </form>

      <div className="grid gap-2 md:grid-cols-2">
        <input
          type="text"
          value={originQuery}
          disabled={loading || locating}
          onChange={(e) => {
            setOriginQuery(e.target.value);
            // Typing an origin overrides a previously captured device location.
            setUseDeviceOrigin(false);
            setRouteInfo(null);
            setRouteOrigin(null);
          }}
          placeholder="Enter an origin, or use your current location"
          aria-label="Origin location"
          className="rounded border bg-background px-3 py-2 text-sm"
        />
        <div className="flex items-center rounded border px-3 text-xs text-muted-foreground">
          Destination: {selected?.name ?? "Select a place result"}
        </div>
      </div>

      <label className="flex w-fit items-center gap-2 text-sm">
        <span>Travel mode</span>
        <select
          value={travelMode}
          onChange={(event) => {
            const mode = event.currentTarget.value;
            if (isTravelMode(mode)) setTravelMode(mode);
          }}
          className="rounded border bg-background px-2 py-1"
        >
          <option value="driving">Driving</option>
          <option value="walking">Walking</option>
          <option value="bike">Bicycling</option>
        </select>
      </label>

      {error && (
        <div className="rounded border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}
      {fullscreenError && (
        <div className="rounded border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {fullscreenError}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded border p-3 md:col-span-1">
          <h2 className="mb-2 text-sm font-medium">Search Results</h2>
          {suggestions.length === 0 ? (
            <p className="text-xs text-muted-foreground">No places searched yet.</p>
          ) : (
            <ul className="space-y-2">
              {suggestions.map((s) => (
                <li key={s.placeId}>
                  <button
                    type="button"
                    onClick={() => handleSelect(s.placeId)}
                    className="w-full rounded border p-2 text-left text-xs hover:bg-muted"
                  >
                    <div className="font-medium">{s.name}</div>
                    {s.address ? (
                      <div className="text-xs text-muted-foreground truncate">{s.address}</div>
                    ) : null}
                    {typeof s.distanceMeters === "number" ? (
                      <div className="text-xs text-muted-foreground">
                        {s.distanceMeters >= 1000 ? `${(s.distanceMeters / 1000).toFixed(1)} km` : `${Math.round(s.distanceMeters)} m`}
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground">Distance unavailable</div>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex min-h-85 flex-col justify-between rounded border bg-muted/20 p-4 md:col-span-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Interactive Ola Maps Viewport (Zoom {zoom})</span>
            {selected?.latitude != null && selected?.longitude != null && (
              <span>
                {selected.latitude.toFixed(4)}, {selected.longitude.toFixed(4)}
              </span>
            )}
          </div>

          <div className="my-3 flex-1 overflow-hidden rounded">
            <OlaMapsWebSdkComponent
              heightClassName="h-56"
              center={
                selected?.latitude != null && selected?.longitude != null
                  ? [selected.longitude, selected.latitude]
                  : suggestions.find((s) => s.latitude != null && s.longitude != null)
                    ? [
                        suggestions.find((s) => s.latitude != null && s.longitude != null)!.longitude!,
                        suggestions.find((s) => s.latitude != null && s.longitude != null)!.latitude!,
                      ]
                    : routeOrigin
                      ? [routeOrigin.longitude, routeOrigin.latitude]
                      : undefined
              }
              zoom={zoom}
              markers={[
                ...suggestions
                  .filter((s) => s.latitude != null && s.longitude != null)
                  .slice(0, 12)
                  .map((s) => ({
                    lat: s.latitude!,
                    lng: s.longitude!,
                    label: s.name,
                    color: "#3b82f6",
                  })),
                ...(selected?.latitude != null && selected?.longitude != null
                  ? [{ lat: selected.latitude, lng: selected.longitude, label: selected.name, color: "#ef4444" }]
                  : []),
                ...(routeOrigin
                  ? [
                      {
                        lat: routeOrigin.latitude,
                        lng: routeOrigin.longitude,
                        label: routeOrigin.label,
                        color: "#22c55e",
                      },
                    ]
                  : []),
              ]}
              routeCoordinates={routeInfo?.routeCoordinates ?? []}
            />
          </div>

          {selected ? (
            <div className="mt-4 rounded border bg-background p-3">
              <div className="text-sm font-semibold">{selected.name}</div>
              <div className="mt-1 text-xs text-muted-foreground">{selected.address}</div>
              {selected.latitude !== null && selected.longitude !== null && (
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                  <span>
                    Coordinates: {selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)}
                  </span>
                  <button
                    type="button"
                    onClick={handleDirections}
                    disabled={loading || locating}
                    className="rounded border px-2 py-1 text-xs font-medium hover:bg-muted"
                  >
                    Get Directions
                  </button>
                </div>
              )}
              {routeInfo && (
                <div className="mt-2 space-y-1 rounded bg-muted/40 p-2 text-xs">
                  <div>
                    {routeInfo.mode}: {(routeInfo.distanceMeters / 1000).toFixed(2)} km ·{" "}
                    {Math.round(routeInfo.durationSeconds / 60)} min
                  </div>
                  <p className="text-muted-foreground">
                    The route line is an approximate trace connecting maneuver points, not full road-level geometry.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="my-auto text-center text-sm text-muted-foreground">
              Select a place marker/result to inspect its details.
            </div>
          )}
        </div>
      </div>
      <MapsVoiceAssistant
        onSearchQuery={(q) => {
          setQuery(q);
          void handleSearch({ preventDefault: () => {} } as React.FormEvent, q);
        }}
        onNearbySearch={() => {
          void handleNearby();
        }}
      />
      <SavedAndSharePanel />
    </div>
  );
}
