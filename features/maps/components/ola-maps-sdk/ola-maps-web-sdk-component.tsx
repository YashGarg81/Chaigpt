"use client";

import * as React from "react";
import { useEffect, useRef, useState } from "react";
import type { OlaMaps, OlaMapsWeb } from "olamaps-web-sdk";

export interface OlaMapMarker {
  lat: number;
  lng: number;
  label?: string;
  color?: string;
}

export interface OlaMapsWebSdkProps {
  center?: [number, number];
  zoom?: number;
  markers?: OlaMapMarker[];
  routeCoordinates?: Array<[number, number]>;
  className?: string;
  heightClassName?: string;
}

interface MapViewData {
  center: [number, number];
  zoom: number;
  markers: OlaMapMarker[];
  routeCoordinates: Array<[number, number]>;
}

const OLA_LITE_STYLE_URL =
  "https://api.olamaps.io/tiles/vector/v1/styles/default-light-lite/style.json?key=0.4.0";

function updateMapOverlays(
  map: OlaMapsWeb.Map,
  olaMaps: OlaMaps,
  markers: OlaMapsWeb.Marker[],
  viewData: MapViewData
): void {
  for (const marker of markers) marker.remove();
  markers.length = 0;

  for (const markerData of viewData.markers) {
    const marker = olaMaps
      .addMarker({ color: markerData.color ?? "#ef4444" })
      .setLngLat([markerData.lng, markerData.lat]) as OlaMapsWeb.Marker;
    if (markerData.label && olaMaps.addPopup) {
      const popup = olaMaps
        .addPopup({ offset: [0, -24] })
        .setText(markerData.label) as OlaMapsWeb.Popup;
      marker.setPopup(popup);
    }
    marker.addTo(map);
    markers.push(marker);
  }

  const routeSource = map.getSource("ola-route") as
    | OlaMapsWeb.GeoJSONSource
    | undefined;
  if (viewData.routeCoordinates.length >= 2) {
    const route = {
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "LineString" as const,
        coordinates: viewData.routeCoordinates,
      },
    };
    if (routeSource) {
      routeSource.setData(route);
    } else {
      map.addSource("ola-route", { type: "geojson", data: route });
    }
    if (!map.getLayer("ola-route-line")) {
      map.addLayer({
        id: "ola-route-line",
        type: "line",
        source: "ola-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#3b82f6", "line-width": 4 },
      });
    }
  } else {
    if (map.getLayer("ola-route-line")) map.removeLayer("ola-route-line");
    if (routeSource) map.removeSource("ola-route");
  }

  const allPoints: Array<[number, number]> = [
    ...viewData.markers.map(
      (marker) => [marker.lng, marker.lat] as [number, number]
    ),
    ...viewData.routeCoordinates,
  ];
  if (allPoints.length >= 2) {
    let minLng = allPoints[0][0];
    let maxLng = allPoints[0][0];
    let minLat = allPoints[0][1];
    let maxLat = allPoints[0][1];
    for (const [lng, lat] of allPoints) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    map.fitBounds(
      [
        [minLng, minLat],
        [maxLng, maxLat],
      ],
      { padding: 48, maxZoom: 15 }
    );
  }
}

export function OlaMapsWebSdkComponent({
  center = [0, 0],
  zoom = 2,
  markers = [],
  routeCoordinates = [],
  className = "",
  heightClassName = "h-72",
}: OlaMapsWebSdkProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<OlaMapsWeb.Map | null>(null);
  const olaMapsRef = useRef<OlaMaps | null>(null);
  const markerRefs = useRef<OlaMapsWeb.Marker[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const viewDataRef = useRef<MapViewData>({
    center,
    zoom,
    markers,
    routeCoordinates,
  });

  const centerKey = `${center[0]},${center[1]}`;
  const markersKey = JSON.stringify(markers);
  const routeKey = JSON.stringify(routeCoordinates);

  useEffect(() => {
    viewDataRef.current = { center, zoom, markers, routeCoordinates };
  }, [center, zoom, markers, routeCoordinates]);

  useEffect(() => {
    const apiKey = process.env.NEXT_PUBLIC_OLA_MAPS_WEB_API_KEY?.trim();
    if (!apiKey) {
      queueMicrotask(() => {
        setStatus("error");
        setErrorMessage("NEXT_PUBLIC_OLA_MAPS_WEB_API_KEY is not configured.");
      });
      return;
    }
    if (!containerRef.current) return;

    let cancelled = false;
    let instance: OlaMapsWeb.Map | null = null;
    let fallbackPoll: ReturnType<typeof setInterval> | null = null;
    let overlayRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let resizeObserver: ResizeObserver | null = null;

    async function initMap() {
      try {
        const { OlaMaps } = await import("olamaps-web-sdk");
        if (cancelled || !containerRef.current) return;

        const olaMaps = new OlaMaps({ apiKey: apiKey! });
        const map = (await olaMaps.init({
          container: containerRef.current,
          style: OLA_LITE_STYLE_URL,
          center: viewDataRef.current.center,
          zoom: viewDataRef.current.zoom,
        })) as OlaMapsWeb.Map;
        if (cancelled) {
          map.remove();
          return;
        }

        instance = map;
        mapRef.current = map;
        olaMapsRef.current = olaMaps;

        requestAnimationFrame(() => {
          if (!cancelled) {
            (map as unknown as { resize?: () => void }).resize?.();
          }
        });
        if (typeof ResizeObserver !== "undefined" && containerRef.current) {
          resizeObserver = new ResizeObserver(() => {
            if (!cancelled) {
              (map as unknown as { resize?: () => void }).resize?.();
            }
          });
          resizeObserver.observe(containerRef.current);
        }

        let overlaysAttached = false;
        let overlayAttempts = 0;
        const attachOverlays = () => {
          if (cancelled || overlaysAttached) return;
          // Adding a source or layer before the style finishes loading throws.
          // Keep the loading state and let the load/idle/poll path retry; a
          // failed draw must not permanently wedge the map.
          if (typeof map.isStyleLoaded === "function" && !map.isStyleLoaded()) return;
          overlayAttempts += 1;
          try {
            map.setCenter(viewDataRef.current.center);
            map.setZoom(viewDataRef.current.zoom);
            updateMapOverlays(map, olaMaps, markerRefs.current, viewDataRef.current);
            overlaysAttached = true;
            if (fallbackPoll) {
              clearInterval(fallbackPoll);
              fallbackPoll = null;
            }
            if (overlayRetryTimer) {
              clearTimeout(overlayRetryTimer);
              overlayRetryTimer = null;
            }
            setStatus("ready");
          } catch (err) {
            if (!cancelled && overlayAttempts < 8) {
              overlayRetryTimer = setTimeout(attachOverlays, Math.min(2_000, 250 * overlayAttempts));
              return;
            }
            setStatus("error");
            setErrorMessage(
              err instanceof Error ? err.message : "Failed to draw Ola Maps overlays."
            );
          }
        };

        if (map.loaded()) {
          attachOverlays();
        } else {
          map.once("load", attachOverlays);
          // Some Ola/MapLibre builds never emit `load` after `init()` has
          // already resolved, leaving the overlay stuck even though tiles are
          // visible. `idle` is emitted after the first rendered frame.
          map.once("idle", attachOverlays);
          // Poll instead of using a single timeout: the SDK can create its
          // canvas after init() resolves, and this build does not reliably
          // emit either `load` or `idle`.
          let attempts = 0;
          fallbackPoll = setInterval(() => {
            if (cancelled || overlaysAttached) {
              if (fallbackPoll) {
                clearInterval(fallbackPoll);
                fallbackPoll = null;
              }
              return;
            }
            if (attempts++ >= 40) {
              if (fallbackPoll) {
                clearInterval(fallbackPoll);
                fallbackPoll = null;
              }
              if (!overlaysAttached) {
                setStatus("error");
                setErrorMessage("Ola Maps did not finish loading its map style.");
              }
              return;
            }
            if (containerRef.current?.querySelector("canvas")) {
              attachOverlays();
            }
          }, 500);
        }
      } catch (err) {
        if (!cancelled) {
          setStatus("error");
          setErrorMessage(err instanceof Error ? err.message : "Failed to initialize Ola Maps Web SDK.");
        }
      }
    }

    void initMap();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (fallbackPoll) clearInterval(fallbackPoll);
      if (overlayRetryTimer) clearTimeout(overlayRetryTimer);
      for (const marker of markerRefs.current) marker.remove();
      markerRefs.current = [];
      instance?.remove();
      mapRef.current = null;
      olaMapsRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const olaMaps = olaMapsRef.current;
    if (!map || !olaMaps || !map.loaded()) return;
    map.setCenter(viewDataRef.current.center);
    map.setZoom(viewDataRef.current.zoom);
  }, [centerKey, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    const olaMaps = olaMapsRef.current;
    if (!map || !olaMaps || !map.loaded()) return;
    updateMapOverlays(map, olaMaps, markerRefs.current, viewDataRef.current);
  }, [markersKey, routeKey]);

  return (
    <div className={`relative w-full overflow-hidden rounded-lg border bg-zinc-950 ${heightClassName} ${className}`}>
      <div ref={containerRef} className="h-full w-full" />
      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-zinc-950/70 text-xs text-muted-foreground">
          Loading Ola Maps…
        </div>
      )}
      {status === "error" && (
        <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/90 p-4 text-center text-xs text-destructive">
          {errorMessage ?? "Unable to load Ola Maps."}
        </div>
      )}
    </div>
  );
}
