"use client";

import { OlaMapsWebSdkComponent } from "@/features/maps/components/ola-maps-sdk/ola-maps-web-sdk-component";
import { renderRichToolCards } from "./rich-response-cards";
import { renderWeatherCurrencyToolCards } from "./weather-currency-cards";
import { summarizePlaceIntelligence } from "@/features/maps/utils/phase6-intelligence";

import * as React from "react";
import Image from "next/image";
import { isTextUIPart, type ChatStatus, type UIMessage } from "ai";
import {
  CheckIcon,
  CopyIcon,
  HistoryIcon,
  PencilIcon,
  RefreshCwIcon,
  AlertCircleIcon,
} from "lucide-react";
import type { SentAttachmentMeta } from "./chat-composer";
import { MessageAttachments } from "@/features/attachments/components/message-attachments";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { MessageVersionItem } from "../actions/branch-actions";
import { Textarea } from "@/components/ui/textarea";

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageActions,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import { Loader } from "@/components/ai-elements/loader";
import { Button } from "@/components/ui/button";

/** Extracts plain text from a `UIMessage` by joining all text parts. */
function getMessageText(message: UIMessage) {
  return (message.parts ?? [])
    .filter(isTextUIPart)
    .map((part) => part.text)
    .join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function readCoordinates(
  longitude: unknown,
  latitude: unknown
): { longitude: number; latitude: number } | null {
  if (
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90
  ) {
    return null;
  }
  return { longitude, latitude };
}

const OLA_TOOL_LABELS: Record<string, string> = {
  get_directions: "route",
  search_places: "places",
  nearby_places: "nearby places",
  geocode_location: "location",
  get_distance_matrix: "distance matrix",
  get_route_optimization: "optimised route",
  reverse_geocode: "address",
  get_place_details: "place details",
  advanced_place_details: "place details",
  get_elevation: "elevation",
  get_nearest_roads: "nearest roads",
  snap_to_road: "snapped roads",
  get_speed_limits: "speed limits",
  validate_address: "address validation",
  get_place_photo: "place photo",
  manage_geofence: "geofence",
  get_current_location: "your location",
  fleet_planner: "fleet plan",
  street_view: "street view",
  plan_trip: "trip itinerary",
};

/** Tools that get a dedicated card further down; everything else here is generic. */
const OLA_DEDICATED_CARD_TOOLS = new Set([
  "get_directions",
  "search_places",
  "nearby_places",
  "geocode_location",
  "get_distance_matrix",
  "get_route_optimization",
  "plan_trip",
]);

/** Only these tools may render a map card at all. */
const OLA_CARD_TOOLS = new Set([...OLA_DEDICATED_CARD_TOOLS, ...Object.keys(OLA_TOOL_LABELS)]);

function olaText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function olaNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * A compact, structured card for the Ola tools that previously produced no
 * visible result at all (they fell through the dedicated branches and were
 * silently dropped). Values are projected from the normalised result; raw
 * provider JSON is never rendered.
 */
function renderStructuredOlaCard(
  toolName: string,
  result: Record<string, unknown>
): React.ReactNode | null {
  const rows: Array<{ label: string; value: string }> = [];
  const add = (label: string, value: string | null) => {
    if (value) rows.push({ label, value });
  };
  const coordinates = (lat: unknown, lng: unknown): string | null => {
    const latitude = olaNumber(lat);
    const longitude = olaNumber(lng);
    return latitude === null || longitude === null
      ? null
      : `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
  };

  if (toolName === "reverse_geocode") {
    add("Address", olaText(result.formattedAddress));
    add("Coordinates", coordinates(result.latitude, result.longitude));
  } else if (toolName === "get_place_details" || toolName === "advanced_place_details") {
    const placeSummary = summarizePlaceIntelligence({
      name: olaText(result.name) ?? "",
      rating: typeof result.rating === "number" ? result.rating : undefined,
      openingHours: olaText(result.openingHours) ?? undefined,
      phone: olaText(result.phone) ?? undefined,
    });
    add("Name", placeSummary.name);
    add("Address", olaText(result.formattedAddress));
    add("Coordinates", coordinates(result.latitude, result.longitude));
    add("Rating", placeSummary.rating === null ? "Unavailable" : String(placeSummary.rating));
    add("Opening hours", placeSummary.openingHours ?? "Unavailable");
    add("Phone", placeSummary.phone ?? "Unavailable");
    if (Array.isArray(result.types)) {
      const types = result.types.filter((t): t is string => typeof t === "string").slice(0, 6);
      add("Types", types.length > 0 ? types.join(", ") : null);
    }
  } else if (toolName === "get_elevation") {
    add("Coordinates", coordinates(result.latitude, result.longitude));
    const elevation = olaNumber(result.elevationMeters);
    add("Elevation", elevation === null ? "Unavailable" : `${elevation.toFixed(1)} m`);
  } else if (toolName === "get_nearest_roads") {
    const roads = Array.isArray(result.results) ? result.results.filter(isRecord) : [];
    add("Road matches", `${roads.length}`);
    const nearest = roads
      .map((road) => olaNumber(road.distanceMeters))
      .filter((distance): distance is number => distance !== null)
      .sort((a, b) => a - b)[0];
    add("Nearest road", nearest === undefined ? "Unavailable" : `${nearest.toFixed(0)} m away`);
  } else if (toolName === "snap_to_road") {
    const snapped = Array.isArray(result.snappedPoints) ? result.snappedPoints.filter(isRecord) : [];
    add("Snapped points", `${snapped.length}`);
    const first = snapped[0];
    add("First snapped point", first ? coordinates(first.lat, first.lng) : null);
  } else if (toolName === "get_speed_limits") {
    const limits = Array.isArray(result.speedLimits) ? result.speedLimits.filter(isRecord) : [];
    const snapped = Array.isArray(result.snappedPoints) ? result.snappedPoints.filter(isRecord) : [];
    add("Snapped points", `${snapped.length}`);
    add("Speed-limit entries", `${limits.length}`);
    if (limits.length === 0) add("Speed limits", "Unavailable");
    else {
      for (const entry of limits.slice(0, 5)) {
        const index = olaNumber(entry.originalIndex);
        const speed = olaNumber(entry.speedLimitKmh);
        if (speed === null) continue;
        add(index === null ? "Speed limit" : `Point ${index + 1}`, `${speed} km/h`);
      }
    }
  } else if (toolName === "validate_address") {
    const valid = result.valid === true;
    add("Verdict", result.valid === undefined ? "Unavailable" : valid ? "Valid address" : "Not a valid address");
    add("Address", olaText(result.formattedAddress));
  } else if (toolName === "get_place_photo") {
    const url = olaText(result.photoUrl);
    if (url) rows.push({ label: "Photo", value: url });
  } else if (toolName === "manage_geofence") {
    const geofences = Array.isArray(result.geofences) ? result.geofences.filter(isRecord) : [];
    const geofence = isRecord(result.geofence) ? result.geofence : null;
    if (geofences.length > 0) {
      add("Geofences", `${geofences.length}`);
      for (const item of geofences.slice(0, 5)) {
        add(olaText(item.name) ?? "Geofence", olaText(item.geofenceId));
      }
    }
    if (geofence) {
      add("Name", olaText(geofence.name));
      const radius = olaNumber(geofence.radiusMeters);
      add("Radius", radius === null ? null : `${radius.toFixed(0)} m`);
      add("Geofence ID", olaText(geofence.geofenceId));
    }
    if (typeof result.isInside === "boolean") {
      add("Entity", result.isInside ? "Inside the geofence" : "Outside the geofence");
    }
    if (typeof result.deleted === "boolean" && result.deleted) add("Deleted", "Yes");
  } else if (toolName === "get_current_location") {
    add("Coordinates", coordinates(result.latitude, result.longitude));
    const accuracy = olaNumber(result.accuracyMeters);
    add("Accuracy", accuracy === null ? null : `Â±${accuracy.toFixed(0)} m`);
    add("Address", olaText(result.address));
  }

  if (rows.length === 0) return null;
  const title = OLA_TOOL_LABELS[toolName] ?? "location data";
  return (
    <div className="mb-3 rounded-lg border bg-card p-3 text-xs text-card-foreground">
      <div className="mb-1.5 font-medium capitalize text-foreground">{title}</div>
      <dl className="space-y-1">
        {rows.map((row, index) =>
          row.label === "Photo" ? (
            <div key={index}>
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd>
                <a className="underline" href={row.value} rel="noreferrer" target="_blank">
                  Open photo
                </a>
              </dd>
            </div>
          ) : (
            <div key={index} className="flex gap-2">
              <dt className="shrink-0 text-muted-foreground">{row.label}:</dt>
              <dd className="text-foreground">{row.value}</dd>
            </div>
          )
        )}
      </dl>
    </div>
  );
}

/**
 * Loading and failure states for map tool calls. Previously a pending call
 * rendered nothing and a failed call was skipped silently, so the chat looked
 * frozen while the provider worked and gave no signal when it failed.
 */
function OlaToolStatus({
  state,
  label,
  message,
}: {
  state: "loading" | "error";
  label: string;
  message?: string;
}) {
  const failed = state === "error";
  return (
    <div
      role={failed ? "alert" : "status"}
      aria-busy={!failed}
      className="mb-3 rounded-lg border bg-card px-3 py-2 text-xs text-card-foreground"
    >
      <span className="font-medium">
        {failed ? `Could not load ${label}.` : `Loading ${label}â€¦`}
      </span>
      {message ? (
        <span className="ml-1 text-muted-foreground">{message}</span>
      ) : null}
    </div>
  );
}
function renderOlaMapsToolCards(message: UIMessage) {
  if (message.role !== "assistant" || !Array.isArray(message.parts)) return null;
  const cards: React.ReactNode[] = [];
  const hasDirectionsTool = message.parts.some((rawPart) => {
    const part = rawPart as Record<string, unknown>;
    const type = String(part?.type ?? "");
    return (
      type === "tool-get_directions" ||
      (type === "dynamic-tool" && part.toolName === "get_directions")
    );
  });

  for (let i = 0; i < message.parts.length; i++) {
    const part = message.parts[i] as Record<string, unknown>;
    const type = String(part?.type ?? "");
    const toolName =
      type === "dynamic-tool"
        ? String(part.toolName ?? "")
        : type.startsWith("tool-")
          ? type.slice(5)
          : "";
    if (!OLA_CARD_TOOLS.has(toolName)) {
      continue;
    }
    const output = isRecord(part.output) ? part.output : undefined;
    const label = OLA_TOOL_LABELS[toolName] ?? "location data";
    if (!output) {
      const state = String(part.state ?? "");
      if (state === "output-error") {
        const detail =
          typeof part.errorText === "string" ? part.errorText.slice(0, 200) : "";
        cards.push(
          <OlaToolStatus key={`ola-${i}`} state="error" label={label} message={detail} />
        );
      } else if (state === "input-available" || state === "input-streaming") {
        cards.push(<OlaToolStatus key={`ola-${i}`} state="loading" label={label} />);
      }
      continue;
    }
    if (typeof output.error === "string") {
      cards.push(
        <OlaToolStatus
          key={`ola-${i}`}
          state="error"
          label={label}
          message={output.error.slice(0, 200)}
        />
      );
      continue;
    }
    const result = isRecord(output.data) ? output.data : output;

    if (toolName === "get_distance_matrix") {
      const rows = Array.isArray(result.rows) ? result.rows.filter(isRecord) : [];
      const pairsCount = typeof result.pairsCount === "number" ? result.pairsCount : 0;
      if (rows.length > 0 || pairsCount > 0) {
        cards.push(
          <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card p-3 text-card-foreground">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">Distance Matrix</span>
              <span className="text-muted-foreground">{pairsCount} pairs</span>
            </div>
            <div className="space-y-1.5 text-xs">
              {rows.slice(0, 5).map((row, rIdx) => {
                const elements = Array.isArray(row.elements) ? row.elements.filter(isRecord) : [];
                return (
                  <div key={rIdx} className="rounded border bg-muted/30 px-2.5 py-1.5">
                    <span className="font-medium text-foreground">Origin {rIdx + 1}: </span>
                    {elements.map((el, eIdx) => {
                      const dKm = typeof el.distanceMeters === "number" ? `${(el.distanceMeters / 1000).toFixed(2)} km` : "N/A";
                      const dMin = typeof el.durationSeconds === "number" ? `${Math.round(el.durationSeconds / 60)} min` : "N/A";
                      return (
                        <span key={eIdx} className="mr-2 text-muted-foreground">
                          Dest {eIdx + 1}: {el.status === "OK" ? `${dKm} (${dMin})` : String(el.status ?? "UNREACHABLE")}
                        </span>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        );
      }
      continue;
    }

    if (toolName === "get_route_optimization") {
      const distKm = typeof result.distanceMeters === "number" ? (result.distanceMeters / 1000).toFixed(2) : null;
      const durMin = typeof result.durationSeconds === "number" ? Math.round(result.durationSeconds / 60) : null;
      const waypointOrder = Array.isArray(result.waypointOrder)
        ? result.waypointOrder.filter((n): n is number => typeof n === "number")
        : [];
      const routeCoordinates = Array.isArray(result.routeCoordinates)
        ? result.routeCoordinates.filter(isRouteCoordinate)
        : [];
      cards.push(
        <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card text-card-foreground">
          <div className="flex items-center justify-between px-3 py-2 text-xs">
            <span className="font-medium text-foreground">
              {waypointOrder.length > 0 ? "Optimized Route" : "Stop order unavailable"}
            </span>
            {distKm && durMin !== null ? (
              <span className="text-muted-foreground">{distKm} km Â· {durMin} min</span>
            ) : null}
          </div>
          {routeCoordinates.length > 0 ? (
            <OlaMapsWebSdkComponent
              heightClassName="h-56"
              routeCoordinates={routeCoordinates}
              className="rounded-none border-x-0"
            />
          ) : null}
          {waypointOrder.length > 0 ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">
              Stop order: {waypointOrder.map((idx) => `#${idx + 1}`).join(" â†’ ")}
            </div>
          ) : null}
        </div>
      );
      continue;
    }

    if (toolName === "plan_trip") {
      const rawStops = Array.isArray(result.stops) ? result.stops : [];
      const stops = rawStops.filter(isRecord);
      const stopIntelligence = Array.isArray(result.stopIntelligence) ? result.stopIntelligence.filter(isRecord) : [];
      const routeCoordinates = Array.isArray(result.routeCoordinates)
        ? result.routeCoordinates.filter(isRouteCoordinate)
        : [];
      const distKm = typeof result.distanceMeters === "number" ? (result.distanceMeters / 1000).toFixed(2) : null;
      const durMin = typeof result.durationSeconds === "number" ? Math.round(result.durationSeconds / 60) : null;
      const rawWaypointOrder = result.waypointOrder;
      const waypointOrder = Array.isArray(rawWaypointOrder)
        ? rawWaypointOrder.filter((index): index is number => typeof index === "number")
        : null;
      const optimizationSuggested = waypointOrder !== null && waypointOrder.length === stops.length;
      const optimizationUnavailable = Array.isArray(output.warnings) &&
        output.warnings.some((w: unknown) => typeof w === "string" && String(w).includes("did not provide a valid optimized stop order"));

      cards.push(
        <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card text-card-foreground">
          <div className="flex items-center justify-between px-3 py-2 text-xs">
            <span className="font-medium text-foreground">
              {optimizationSuggested ? "Optimized Trip Itinerary" : "Trip Itinerary"}
            </span>
            {distKm && durMin !== null ? (
              <span className="text-muted-foreground">{distKm} km Â· {durMin} min</span>
            ) : null}
          </div>
          {optimizationUnavailable && (
            <p className="px-3 py-1 text-xs text-muted-foreground">
              Stop order could not be optimized by the provider; the itinerary is shown in the order you provided.
            </p>
          )}
          {routeCoordinates.length > 0 ? (
            <OlaMapsWebSdkComponent
              heightClassName="h-56"
              routeCoordinates={routeCoordinates}
              className="rounded-none border-x-0"
            />
          ) : null}
          <div className="px-3 py-2 text-xs text-muted-foreground space-y-1">
            <div>
              <span className="font-medium">Stops ({stops.length}):</span>{" "}
              {stops.map((s, idx) => (
                <span key={String(idx)} className="ml-1">
                  {idx + 1}. {String(s.name ?? "Unnamed stop")}{idx < stops.length - 1 ? ", " : ""}
                </span>
              ))}
            </div>
            {optimizationSuggested && waypointOrder ? (
              <div>Stop order: {waypointOrder.map((idx) => `#${idx + 1}`).join(" â†’ ")}</div>
            ) : null}
          </div>
          {stopIntelligence.length > 0 && (
            <div className="px-3 pb-2 text-xs text-muted-foreground">
              <div className="mb-1 font-medium">Place details</div>
              {stopIntelligence.map((s, idx) => {
                const missing = Array.isArray(s.missingFields) && s.missingFields.length > 0
                  ? ` (unavailable: ${String(s.missingFields.join(", "))})`
                  : "";
                return (
                  <div key={String(idx)} className="truncate">
                    {String(s.name ?? "Place")}{missing}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
      continue;
    }

    if (toolName === "get_directions") {
      const distKm = typeof result.distanceMeters === "number" ? (result.distanceMeters / 1000).toFixed(2) : null;
      const durMin = typeof result.durationSeconds === "number" ? Math.round(result.durationSeconds / 60) : null;
      const routeCoordinates = Array.isArray(result.routeCoordinates)
        ? result.routeCoordinates.filter(isRouteCoordinate)
        : [];
      const hasFullRouteGeometry = result.geometryQuality === "full";
      const steps = Array.isArray(result.steps)
        ? result.steps.filter(isRecord).slice(0, 8)
        : [];
      const alternatives = Array.isArray(result.alternatives)
        ? result.alternatives.filter(isRecord).slice(0, 3)
        : [];
      const inp = part.input as Record<string, unknown> | undefined;
      const originLat = typeof inp?.originLat === "number" ? inp.originLat : null;
      const originLng = typeof inp?.originLng === "number" ? inp.originLng : null;
      const destLat = typeof inp?.destLat === "number" ? inp.destLat : null;
      const destLng = typeof inp?.destLng === "number" ? inp.destLng : null;
      const waypointCount = Array.isArray(inp?.waypoints) ? inp.waypoints.length : 0;
      const mapMarkers = [];
      if (originLat !== null && originLng !== null) mapMarkers.push({ lat: originLat, lng: originLng, label: "Origin", color: "#22c55e" });
      if (destLat !== null && destLng !== null) mapMarkers.push({ lat: destLat, lng: destLng, label: "Destination", color: "#ef4444" });
      if (Array.isArray(inp?.waypoints)) {
        inp.waypoints.slice(0, 25).forEach((waypoint, waypointIndex) => {
          if (!isRecord(waypoint)) return;
          const waypointLat = olaNumber(waypoint.latitude);
          const waypointLng = olaNumber(waypoint.longitude);
          if (waypointLat === null || waypointLng === null) return;
          mapMarkers.push({
            lat: waypointLat,
            lng: waypointLng,
            label: `Stop ${waypointIndex + 1}`,
            color: "#f59e0b",
          });
        });
      }
      const mapCenter: [number, number] | undefined =
        destLat !== null && destLng !== null ? [destLng, destLat] : undefined;
      cards.push(
        <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card text-card-foreground">
          <div className="flex items-center justify-between px-3 py-2 text-xs">
            <span className="font-medium text-foreground">Route Details</span>
            {distKm && durMin !== null ? (
              <span className="text-muted-foreground">{distKm} km Â· {durMin} min</span>
            ) : null}
          </div>
          <OlaMapsWebSdkComponent
            heightClassName="h-64"
            markers={mapMarkers}
            center={mapCenter}
            routeCoordinates={routeCoordinates}
            className="rounded-none border-x-0"
          />
          <p className="px-3 pt-2 text-xs text-muted-foreground">
            {hasFullRouteGeometry
              ? "Road-following route geometry from Ola Maps."
              : "Full route geometry is unavailable; this line connects maneuver points and is approximate."}
            {waypointCount > 0
              ? ` Via ${waypointCount} stop${waypointCount === 1 ? "" : "s"}.`
              : ""}
          </p>
          {steps.length > 0 && (
            <div className="border-t px-3 py-3">
              <div className="mb-2 text-xs font-medium">Directions</div>
              <ol className="space-y-1.5">
                {steps.map((step, stepIndex) => (
                  <li key={stepIndex} className="flex gap-2 text-xs text-muted-foreground">
                    <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
                    <span>
                      {String(step.instruction || "Continue")}
                      {typeof step.distanceMeters === "number" && step.distanceMeters > 0
                        ? ` Â· ${step.distanceMeters >= 1000 ? `${(step.distanceMeters / 1000).toFixed(1)} km` : `${step.distanceMeters} m`}`
                        : ""}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {alternatives.length > 0 && (
            <div className="border-t px-3 py-3">
              <div className="mb-2 text-xs font-medium">Suggested Routes</div>
              <div className="space-y-1.5">
                {alternatives.map((alternative, alternativeIndex) => {
                  const distance =
                    typeof alternative.distanceMeters === "number"
                      ? `${(alternative.distanceMeters / 1000).toFixed(1)} km`
                      : null;
                  const duration =
                    typeof alternative.durationSeconds === "number"
                      ? `${Math.round(alternative.durationSeconds / 60)} min`
                      : null;
                  return (
                    <div
                      key={alternativeIndex}
                      className="flex items-center justify-between rounded border px-2 py-1.5 text-xs"
                    >
                      <span>{String(alternative.summary || `Suggested Route ${alternativeIndex + 2}`)}</span>
                      <span className="text-muted-foreground">
                        {[distance, duration].filter(Boolean).join(" Â· ")}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      );
    } else if (
      toolName === "search_places" ||
      toolName === "nearby_places" ||
      toolName === "geocode_location"
    ) {
      const resultItems = Array.isArray(result.places)
        ? result.places
        : Array.isArray(result.results)
          ? result.results
          : [];
      const items = resultItems.filter(isRecord);
      if (
        items.length === 0 &&
        toolName === "geocode_location" &&
        isRouteCoordinate([result.longitude, result.latitude])
      ) {
        items.push({
          name: result.formattedAddress,
          address: result.formattedAddress,
          latitude: result.latitude,
          longitude: result.longitude,
        });
      }
      if (items.length > 0 || toolName === "nearby_places") {
        const visibleItems = items.slice(0, toolName === "nearby_places" ? 10 : 4);
        const mapMarkers = items
          .slice(0, toolName === "nearby_places" ? 10 : 4)
          .flatMap((place) => {
            const coordinates = readCoordinates(place.longitude, place.latitude);
            return coordinates
              ? [{
                  lat: coordinates.latitude,
                  lng: coordinates.longitude,
                  label: String(place.name ?? "Location"),
                }]
              : [];
          });
        const firstWithCoords = items
          .map((place) => ({
            place,
            coordinates: readCoordinates(place.longitude, place.latitude),
          }))
          .find((entry) => entry.coordinates !== null);
        const mapCenter: [number, number] | undefined =
          firstWithCoords?.coordinates
            ? [
                firstWithCoords.coordinates.longitude,
                firstWithCoords.coordinates.latitude,
              ]
            : undefined;
        cards.push(
          <div key={`ola-${i}`} className="mb-3 rounded-lg border bg-card p-3 text-xs text-card-foreground">
            <div className="mb-1.5 font-medium text-foreground">
              {toolName === "nearby_places" ? "Nearby Places" : "Ola Maps Locations"}
            </div>
            {visibleItems.length > 0 ? (
              <ul className="mb-2 space-y-1 text-muted-foreground">
                {visibleItems.map((p, idx) => (
                  <li key={idx}>
                    <span className="font-medium text-foreground">{String(p.name ?? p.address ?? "Location")}</span>
                    {p.address && p.name ? ` â€” ${String(p.address)}` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mb-2 text-muted-foreground">No nearby places were found.</p>
            )}
            {mapMarkers.length > 0 && !hasDirectionsTool && (
              <OlaMapsWebSdkComponent
                heightClassName="h-40"
                markers={mapMarkers}
                center={mapCenter}
                zoom={mapMarkers.length === 1 ? 14 : 11}
              />
            )}
          </div>
        );
      }
    } else {
      if (toolName === "fleet_planner") {
        const vehicles = Array.isArray(result.vehicles) ? result.vehicles.filter(isRecord) : [];
        const totalKm = olaNumber(result.totalDistanceKm);
        const spills = Array.isArray(result.spillPackageIds)
          ? result.spillPackageIds.filter((id): id is string => typeof id === "string")
          : [];
        const warnings = Array.isArray(output.warnings)
          ? output.warnings.filter((warning): warning is string => typeof warning === "string")
          : [];
        cards.push(
          <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card p-3 text-xs text-card-foreground">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">Fleet Plan</span>
              <span className="text-right text-muted-foreground">
                {vehicles.length} vehicle{vehicles.length === 1 ? "" : "s"}
                {totalKm !== null ? ` Â· ${totalKm.toFixed(2)} km total` : ""}
              </span>
            </div>
            {warnings.length > 0 ? (
              <ul className="mb-2 space-y-1 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-muted-foreground">
                {warnings.slice(0, 3).map((warning, warningIndex) => (
                  <li key={warningIndex}>{warning}</li>
                ))}
              </ul>
            ) : null}
            {vehicles.length === 0 ? (
              <p className="text-muted-foreground">No vehicle assignments were returned.</p>
            ) : (
              <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                {vehicles.map((vehicle, vehicleIndex) => {
                  const id = olaText(vehicle.id) ?? `Vehicle ${vehicleIndex + 1}`;
                  const legs = Array.isArray(vehicle.legs) ? vehicle.legs.filter(isRecord) : [];
                  const distance = olaNumber(vehicle.distanceMeters);
                  const capacity = olaNumber(vehicle.capacityKg);
                  const remaining = olaNumber(vehicle.remainingCapacityKg);
                  const onDuty = typeof vehicle.onDuty === "boolean" ? vehicle.onDuty : null;
                  return (
                    <div key={vehicleIndex} className="rounded border bg-muted/30 px-2.5 py-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <span className="font-medium text-foreground">
                          {id}
                          {onDuty === false ? (
                            <span className="ml-1 rounded bg-muted px-1 py-0.5 text-[10px] font-normal text-muted-foreground">off duty</span>
                          ) : null}
                        </span>
                        <span className="text-muted-foreground">
                          {[
                            `${legs.length} stop${legs.length === 1 ? "" : "s"}`,
                            distance === null ? null : `${(distance / 1000).toFixed(2)} km`,
                            capacity === null ? null : `${capacity.toFixed(0)} kg capacity`,
                            remaining === null ? null : `${remaining.toFixed(0)} kg left`,
                          ].filter(Boolean).join(" Â· ")}
                        </span>
                      </div>
                      {legs.length === 0 ? (
                        <p className="mt-1 text-muted-foreground">No route was assigned to this vehicle.</p>
                      ) : (
                        <ol className="mt-1.5 space-y-1">
                          {legs.map((leg, legIndex) => {
                            const packageId = olaText(leg.packageId);
                            const startAddress = olaText(leg.startAddress);
                            const endAddress = olaText(leg.endAddress);
                            const legDistance = olaNumber(leg.distanceMeters);
                            const legDuration = olaNumber(leg.durationSeconds);
                            return (
                              <li key={legIndex} className="flex gap-1.5 text-muted-foreground">
                                <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
                                <span>
                                  <span className="text-foreground">{packageId ?? `Stop ${legIndex + 1}`}</span>
                                  {startAddress || endAddress
                                    ? `: ${startAddress ?? "Unknown"} â†’ ${endAddress ?? "Unknown"}`
                                    : ""}
                                  {legDistance !== null || legDuration !== null ? (
                                    <span>
                                      {" "}Â· {[
                                        legDistance === null ? null : `${(legDistance / 1000).toFixed(2)} km`,
                                        legDuration === null ? null : `${Math.round(legDuration / 60)} min`,
                                      ].filter(Boolean).join(" Â· ")}
                                    </span>
                                  ) : null}
                                </span>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {spills.length > 0 ? (
              <p className="mt-2 text-muted-foreground">
                Unassigned packages ({spills.length}): {spills.slice(0, 10).join(", ")}
                {spills.length > 10 ? ` and ${spills.length - 10} more` : ""}
              </p>
            ) : null}
          </div>
        );
        continue;
      }

    if (toolName === "street_view") {
      const imagePath = olaText(result.imagePath);
      const safePath = imagePath && imagePath.startsWith("/api/maps/streetview/image?") ? imagePath : null;
      const latitude = olaNumber(result.latitude);
      const longitude = olaNumber(result.longitude);
      cards.push(
        <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card text-card-foreground">
          <div className="flex items-center justify-between px-3 py-2 text-xs">
            <span className="font-medium text-foreground">Street View</span>
            {latitude !== null && longitude !== null ? (
              <span className="text-muted-foreground">{latitude.toFixed(5)}, {longitude.toFixed(5)}</span>
            ) : null}
          </div>
          {safePath ? (
            <Image
              alt="Ola Maps Street View of the requested location"
              className="h-auto w-full"
              height={360}
              src={safePath}
              unoptimized
              width={640}
            />
          ) : (
            <p className="px-3 pb-2 text-xs text-muted-foreground">Street View imagery is unavailable for this point.</p>
          )}
        </div>
      );
      continue;
    }

    if (toolName === "get_speed_limits") {
      const limits = Array.isArray(result.speedLimits) ? result.speedLimits.filter(isRecord) : [];
      const status = olaText(result.status);
      cards.push(
        <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card p-3 text-xs text-card-foreground">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium text-foreground">Speed Limits</span>
            <span className="text-muted-foreground">
              {status ? `${status} Â· ` : ""}{limits.length} entr{limits.length === 1 ? "y" : "ies"}
            </span>
          </div>
          {limits.length === 0 ? (
            <p className="text-muted-foreground">No speed limits were returned for these points.</p>
          ) : (
            <div className="space-y-1">
              {limits.slice(0, 8).map((entry, entryIndex) => {
                const index = olaNumber(entry.originalIndex);
                const speed = olaNumber(entry.speedLimitKmh);
                return (
                  <div key={entryIndex} className="flex justify-between rounded border px-2 py-1">
                    <span>{index === null ? `Entry ${entryIndex + 1}` : `Point ${index + 1}`}</span>
                    <span className="text-muted-foreground">{speed === null ? "Unavailable" : `${speed} km/h`}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
      continue;
    }

    const structured = renderStructuredOlaCard(toolName, result);
      if (structured) {
        cards.push(<React.Fragment key={`ola-${i}`}>{structured}</React.Fragment>);
      }
    }
  }
  return cards.length > 0 ? cards : null;
}

type ChatMessagesProps = {
  messages: UIMessage[];
  senderNames?: Record<string, string>;
  viewerId?: string;
  status: ChatStatus;
  error?: Error | null;
  onRegenerate?: () => void;
  onEditMessage?: (messageId: string, newContent: string) => Promise<void> | void;
  onLoadVersions?: (messageId: string) => Promise<MessageVersionItem[]>;
  onRestoreVersion?: (versionMessageId: string) => Promise<void> | void;
};

/**
 * Renders the conversation message list with markdown responses, inline user
 * message editing, version history inspection/restoration, copy/regenerate actions,
 * error retry banner, and scroll-to-bottom.
 */
export function ChatMessages({
  messages,
  senderNames,
  viewerId,
  status,
  error,
  onRegenerate,
  onEditMessage,
  onLoadVersions,
  onRestoreVersion,
}: ChatMessagesProps) {
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editText, setEditText] = React.useState("");
  const [isSavingEdit, setIsSavingEdit] = React.useState(false);
  const [versionsOpen, setVersionsOpen] = React.useState(false);
  const [versions, setVersions] = React.useState<MessageVersionItem[]>([]);
  const [loadingVersions, setLoadingVersions] = React.useState(false);
  const [restoringVersionId, setRestoringVersionId] = React.useState<string | null>(null);
  const isWaiting =
    status === "submitted" && messages.at(-1)?.role === "user";
  const isStreaming = status === "streaming" || status === "submitted";

  async function handleCopy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleSaveEdit(messageId: string) {
    const trimmed = editText.trim();
    if (!trimmed || !onEditMessage || isSavingEdit) return;
    setIsSavingEdit(true);
    try {
      await onEditMessage(messageId, trimmed);
      setEditingId(null);
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function handleOpenVersions(messageId: string) {
    if (!onLoadVersions) return;
    setVersionsOpen(true);
    setLoadingVersions(true);
    try {
      const list = await onLoadVersions(messageId);
      setVersions(list);
    } finally {
      setLoadingVersions(false);
    }
  }

  async function handleRestore(versionId: string) {
    if (!onRestoreVersion || restoringVersionId) return;
    setRestoringVersionId(versionId);
    try {
      await onRestoreVersion(versionId);
      setVersionsOpen(false);
    } finally {
      setRestoringVersionId(null);
    }
  }

  const lastAssistantIndex = messages.findLastIndex(
    (m) => m.role === "assistant"
  );

  return (
    <Conversation>
      <ConversationContent className="mx-auto w-full max-w-220 px-5 py-6 md:px-8 md:py-8">
        {messages.map((message, index) => {
          const text = getMessageText(message);
          const isLastAssistant = index === lastAssistantIndex;
          const isEditing = editingId === message.id;
          const senderId = (message.metadata as { senderUserId?: string } | undefined)?.senderUserId;
          const senderName = senderId && senderId === viewerId ? "You" : senderId && senderNames?.[senderId] || "Participant";

          return (
            <Message key={message.id} from={message.role}>
              <MessageContent>
                {senderNames && message.role === "user" && <p className="text-xs font-medium">{senderName}</p>}
                {isEditing ? (
                  <div className="w-full min-w-60 space-y-2">
                    <Textarea
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void handleSaveEdit(message.id);
                        } else if (e.key === "Escape") {
                          setEditingId(null);
                        }
                      }}
                      rows={3}
                      aria-label="Edit message"
                      className="min-h-20 resize-y text-sm"
                      autoFocus
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setEditingId(null)}
                        disabled={isSavingEdit}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!editText.trim() || isSavingEdit}
                        onClick={() => void handleSaveEdit(message.id)}
                      >
                        {isSavingEdit ? "Savingâ€¦" : "Save & Resend"}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    {(() => {
                      const msgAttachments = (
                        message.metadata as
                          | { attachments?: SentAttachmentMeta[] }
                          | undefined
                      )?.attachments;
                      if (!msgAttachments?.length) return null;
                      return <MessageAttachments attachments={msgAttachments} />;
                    })()}
                    {renderOlaMapsToolCards(message)}
                    {renderWeatherCurrencyToolCards(message)}
                    {renderRichToolCards(message)}
                    <MessageResponse>{text}</MessageResponse>
                  </>
                )}
              </MessageContent>

              {!isEditing &&
              text.trim().length > 0 &&
              !(isLastAssistant && isStreaming) ? (
                <MessageActions
                  className={
                    message.role === "user" ? "justify-end" : "justify-start"
                  }
                >
                  {message.role === "user" && onEditMessage && !isStreaming ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Edit message"
                      aria-label="Edit message"
                      onClick={() => {
                        setEditingId(message.id);
                        setEditText(text);
                      }}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                  ) : null}

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    title={copiedId === message.id ? "Copied" : "Copy message"}
                    aria-label="Copy message"
                    onClick={() => void handleCopy(message.id, text)}
                    className="size-7 text-muted-foreground hover:text-foreground"
                  >
                    {copiedId === message.id ? (
                      <CheckIcon className="size-3.5 text-emerald-500" />
                    ) : (
                      <CopyIcon className="size-3.5" />
                    )}
                  </Button>

                  {onLoadVersions ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="View versions"
                      aria-label="View versions"
                      onClick={() => void handleOpenVersions(message.id)}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <HistoryIcon className="size-3.5" />
                    </Button>
                  ) : null}

                  {isLastAssistant && onRegenerate ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Regenerate response"
                      aria-label="Regenerate response"
                      onClick={onRegenerate}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <RefreshCwIcon className="size-3.5" />
                    </Button>
                  ) : null}
                </MessageActions>
              ) : null}
            </Message>
          );
        })}

        {isWaiting ? (
          <Message from="assistant">
            <MessageContent>
              <Loader />
            </MessageContent>
          </Message>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <div className="flex items-center gap-2">
              <AlertCircleIcon className="size-4 shrink-0" />
              <span>{error.message || "Failed to generate response."}</span>
            </div>
            {onRegenerate ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRegenerate}
                className="shrink-0"
              >
                Retry
              </Button>
            ) : null}
          </div>
        ) : null}
      </ConversationContent>
      <ConversationScrollButton aria-label="Scroll to bottom" />

      <Dialog open={versionsOpen} onOpenChange={setVersionsOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Version History</DialogTitle>
            <DialogDescription>
              Inspect previous versions or restore an earlier version non-destructively.
            </DialogDescription>
          </DialogHeader>
          {loadingVersions ? (
            <p className="py-4 text-sm text-muted-foreground">Loading versionsâ€¦</p>
          ) : versions.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No historical versions found.</p>
          ) : (
            <div className="space-y-3">
              {versions.map((v) => (
                <div
                  key={v.id}
                  className="rounded-lg border border-border/70 bg-card/50 p-3 text-sm"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">v{v.versionNumber}</span>
                      {v.isCurrent ? (
                        <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
                          Current
                        </span>
                      ) : null}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {new Date(v.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="line-clamp-4 whitespace-pre-wrap text-muted-foreground">
                    {v.content}
                  </p>
                  {!v.isCurrent && onRestoreVersion ? (
                    <div className="mt-2 flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={restoringVersionId === v.id}
                        onClick={() => void handleRestore(v.id)}
                      >
                        {restoringVersionId === v.id ? "Restoringâ€¦" : "Restore"}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Conversation>
  );
}
