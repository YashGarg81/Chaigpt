"use client";

import Link from "next/link";
import { useState } from "react";
import { OlaMapsWebSdkComponent } from "./ola-maps-sdk/ola-maps-web-sdk-component";

interface PlaceSuggestion {
  placeId: string;
  description: string;
}

interface SelectedPlace {
  placeId: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
}

export function OlaMapsExplorer() {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [selected, setSelected] = useState<SelectedPlace | null>(null);
  const [routeInfo, setRouteInfo] = useState<{ distanceMeters: number; durationSeconds: number } | null>(null);
  const [zoom, setZoom] = useState(12);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/maps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "autocomplete", query: query.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Search failed");
      setSuggestions(json.data?.suggestions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleSelect(placeId: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/maps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "details", placeId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Details lookup failed");
      setSelected(json.data ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Details lookup failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleNearby() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/maps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "nearby", latitude: 12.9716, longitude: 77.5946 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Nearby search failed");
      const places = (json.data?.places ?? []) as Array<{ placeId: string; name: string }>;
      setSuggestions(places.map((p) => ({ placeId: p.placeId, description: p.name })));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nearby search failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleDirections() {
    if (!selected?.latitude || !selected?.longitude) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/maps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "directions",
          originLat: 12.9716,
          originLng: 77.5946,
          destLat: selected.latitude,
          destLng: selected.longitude,
          mode: "driving",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Directions failed");
      setRouteInfo(json.data ?? null);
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
        </div>
      </div>

      <form onSubmit={handleSearch} className="flex gap-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search places in India (e.g. Indiranagar Bengaluru)..."
          className="flex-1 rounded border bg-background px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {loading ? "Searching..." : "Search"}
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={handleNearby}
          className="rounded border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
        >
          Nearby
        </button>
      </form>

      {error && (
        <div className="rounded border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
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
                    {s.description}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex min-h-[340px] flex-col justify-between rounded border bg-muted/20 p-4 md:col-span-2">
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
                  : undefined
              }
              zoom={zoom}
              markers={[
                ...(selected?.latitude != null && selected?.longitude != null
                  ? [{ lat: selected.latitude, lng: selected.longitude, label: selected.name, color: "#ef4444" }]
                  : []),
                ...(routeInfo && selected?.latitude != null && selected?.longitude != null
                  ? [{ lat: 12.9716, lng: 77.5946, label: "Origin", color: "#22c55e" }]
                  : []),
              ]}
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
                    disabled={loading}
                    className="rounded border px-2 py-1 text-xs font-medium hover:bg-muted"
                  >
                    Get Directions
                  </button>
                </div>
              )}
              {routeInfo && (
                <div className="mt-2 rounded bg-muted/40 p-2 text-xs">
                  Route: {(routeInfo.distanceMeters / 1000).toFixed(2)} km ·{" "}
                  {Math.round(routeInfo.durationSeconds / 60)} min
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
    </div>
  );
}
