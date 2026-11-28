"use client";

import * as React from "react";
import { useEffect, useRef, useState } from "react";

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

export function OlaMapsWebSdkComponent({
  center = [77.5946, 12.9716],
  zoom = 12,
  markers = [],
  routeCoordinates = [],
  className = "",
  heightClassName = "h-72",
}: OlaMapsWebSdkProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<unknown>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const centerKey = `${center[0]},${center[1]}`;
  const markersKey = JSON.stringify(markers);
  const routeKey = JSON.stringify(routeCoordinates);

  useEffect(() => {
    const apiKey = process.env.NEXT_PUBLIC_OLA_MAPS_WEB_API_KEY?.trim();
    console.log('Ola Maps API Key:', apiKey);
    if (!apiKey) {
      queueMicrotask(() => {
        setStatus("error");
        setErrorMessage("NEXT_PUBLIC_OLA_MAPS_WEB_API_KEY is not configured.");
      });
      return;
    }
    if (!containerRef.current) return;

    let cancelled = false;
    let instance: { remove?: () => void } | null = null;

    // Async initialization function
    async function initMap() {
      try {
        const { OlaMaps } = await import("olamaps-web-sdk");
        if (cancelled || !containerRef.current) return;

        const olaMaps = new OlaMaps({ apiKey: apiKey! });
        // Use a simple static style that includes a background layer and avoids external resources.
        const minimalStyle = {
          version: 8,
          sources: {},
          layers: [
            {
              id: 'background',
              type: 'background',
              paint: { 'background-color': '#fafafa' },
            },
          ],
        };
        const map = await olaMaps.init({
          container: containerRef.current,
          // Pass the minimal style directly.
          style: minimalStyle,
          center,
          zoom,
        });
        // Suppress missing image warnings that some internal Ola Maps layers may request.
        if (map.on) {
          map.on('styleimagemissing', (e: { id: string }) => {
            console.warn('Missing style image:', e.id);
          });
        }

        // Remove the offending 3d_model_data layer if present
        if (map.on) {
          map.on('load', () => {
            const layerId = '3d_model_data';
            if (map.getLayer && map.getLayer(layerId)) {
              try {
                map.removeLayer(layerId);
                console.log(`Removed layer ${layerId} to avoid source‑layer error`);
              } catch (e) {
                console.warn(`Failed to remove layer ${layerId}:`, e);
              }
            }
          });
        }

        instance = map;
        mapRef.current = map;

        const attachOverlays = () => {
          if (cancelled) return;
          // Markers
          for (const mk of markers) {
            const marker = olaMaps.addMarker({ color: mk.color ?? "#ef4444" }).setLngLat([mk.lng, mk.lat]);
            if (mk.label && olaMaps.addPopup && marker.setPopup) {
              const popup = olaMaps.addPopup({ offset: [0, -24] }).setText(mk.label);
              marker.setPopup(popup);
            }
            marker.addTo(map);
          }

          // Route line
          if (routeCoordinates.length >= 2 && map.addSource && map.addLayer) {
            map.addSource("ola-route", {
              type: "geojson",
              data: {
                type: "Feature",
                properties: {},
                geometry: { type: "LineString", coordinates: routeCoordinates },
              },
            });
            map.addLayer({
              id: "ola-route-line",
              type: "line",
              source: "ola-route",
              layout: { "line-join": "round", "line-cap": "round" },
              paint: { "line-color": "#3b82f6", "line-width": 4 },
            });
          }

          // Fit bounds to all points
          const allPts: Array<[number, number]> = [
            ...markers.map((m) => [m.lng, m.lat] as [number, number]),
            ...routeCoordinates,
          ];
          if (allPts.length >= 2 && map.fitBounds) {
            let minLng = allPts[0][0];
            let maxLng = allPts[0][0];
            let minLat = allPts[0][1];
            let maxLat = allPts[0][1];
            for (const [lng, lat] of allPts) {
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
          setStatus("ready");
        };

        // Attach overlays after map load
        if (map.on) {
          map.on("load", attachOverlays);
        } else {
          attachOverlays();
        }
      } catch (err) {
        if (!cancelled) {
          setStatus("error");
          setErrorMessage(err instanceof Error ? err.message : "Failed to initialize Ola Maps Web SDK.");
        }
      }
    }

    void initMap();

    // Cleanup on unmount
    return () => {
      cancelled = true;
      try {
        instance?.remove?.();
      } catch {
        // ignore cleanup errors
      }
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerKey, zoom, markersKey, routeKey]);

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
