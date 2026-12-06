import { describe, expect, it } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatMessages } from "@/features/conversation/components/chat-messages";

type ToolPart = {
  type: string;
  toolCallId?: string;
  state?: string;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  errorText?: string;
};

function renderAssistant(parts: ToolPart[]): string {
  return renderToStaticMarkup(
    React.createElement(ChatMessages, {
      status: "ready",
      messages: [{ id: "assistant-map", role: "assistant", parts: parts as never }],
    })
  );
}

const directionsOutput = {
  provider: "ola-maps",
  operation: "directions",
  data: {
    distanceMeters: 1520,
    durationSeconds: 320,
    mode: "driving",
    routeCoordinates: [
      [77.59, 12.97],
      [77.6, 12.98],
    ],
    geometryQuality: "full",
    steps: [],
    alternatives: [],
  },
};

describe("Phase 4-L: map tool loading and failure states", () => {
  it("shows a busy loading card while a map tool call is pending", () => {
    const html = renderAssistant([
      {
        type: "tool-get_directions",
        toolCallId: "call-1",
        state: "input-available",
        input: { originLat: 12.97, originLng: 77.59, destLat: 12.98, destLng: 77.6 },
      },
    ]);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading route");
  });

  it("shows an alert instead of silently dropping a failed tool result", () => {
    const html = renderAssistant([
      {
        type: "tool-nearby_places",
        toolCallId: "call-2",
        state: "output-available",
        output: { error: "Ola Maps is not configured", doNotFabricate: true },
      },
    ]);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Could not load nearby places");
    expect(html).toContain("Ola Maps is not configured");
  });

  it("surfaces a transport error reported on the tool part", () => {
    const html = renderAssistant([
      {
        type: "tool-get_distance_matrix",
        toolCallId: "call-3",
        state: "output-error",
        errorText: "Provider timed out",
      },
    ]);
    expect(html).toContain('role="alert"');
    expect(html).toContain("distance matrix");
    expect(html).toContain("Provider timed out");
  });

  it("renders a loading state for a tool that previously produced no card at all", () => {
    const html = renderAssistant([
      {
        type: "tool-get_elevation",
        toolCallId: "call-5",
        state: "input-available",
        input: { latitude: 12.97, longitude: 77.59 },
      },
    ]);
    expect(html).toContain('role="status"');
    expect(html).toContain("Loading elevation");
  });

  it("renders a structured card for address validation", () => {
    const html = renderAssistant([
      {
        type: "tool-validate_address",
        toolCallId: "call-6",
        state: "output-available",
        output: {
          provider: "ola-maps",
          operation: "address_validation",
          data: { valid: true, formattedAddress: "Connaught Place, New Delhi", coordinates: { latitude: 28.63, longitude: 77.21 } },
        },
      },
    ]);
    expect(html).toContain("Valid address");
    expect(html).toContain("Connaught Place, New Delhi");
    expect(html).not.toContain("Could not load");
  });

  it("renders elevation, road and photo results as structured values, not raw JSON", () => {
    const elevation = renderAssistant([
      {
        type: "tool-get_elevation",
        toolCallId: "call-7",
        state: "output-available",
        output: { data: { latitude: 12.9716, longitude: 77.5946, elevationMeters: 920.4 } },
      },
    ]);
    expect(elevation).toContain("920.4 m");
    expect(elevation).toContain("12.97160, 77.59460");

    const roads = renderAssistant([
      {
        type: "tool-get_nearest_roads",
        toolCallId: "call-8",
        state: "output-available",
        output: { data: { results: [{ lat: 12.97, lng: 77.59, distanceMeters: 18 }, { lat: 12.98, lng: 77.6, distanceMeters: 7 }] } },
      },
    ]);
    expect(roads).toContain("2");
    expect(roads).toContain("7 m away");

    const photo = renderAssistant([
      {
        type: "tool-get_place_photo",
        toolCallId: "call-9",
        state: "output-available",
        output: { data: { photoReference: "ref_1", photoUrl: "/api/maps/photo?photo_reference=ref_1" } },
      },
    ]);
    expect(photo).toContain("Open photo");
    expect(photo).toContain("/api/maps/photo?photo_reference=ref_1");
  });
  it("renders every Fleet Planner vehicle, all route legs, and partial results", () => {
    const vehicles = Array.from({ length: 6 }, (_, index) => ({
      id: `V${index + 1}`,
      capacityKg: 120,
      remainingCapacityKg: 30 - index,
      onDuty: index !== 2,
      distanceMeters: 1_000 * (index + 1),
      overviewPolyline: "",
      legs: [
        {
          packageId: `P${index + 1}`,
          distanceMeters: 1_200,
          durationSeconds: 300,
          startAddress: "Warehouse",
          endAddress: `Customer ${index + 1}`,
        },
        {
          packageId: `P${index + 7}`,
          distanceMeters: 2_400,
          durationSeconds: 600,
          startAddress: `Customer ${index + 1}`,
          endAddress: "Depot",
        },
      ],
    }));
    const html = renderAssistant([
      {
        type: "tool-fleet_planner",
        toolCallId: "call-fleet",
        state: "output-available",
        output: {
          data: {
            strategy: "optimal",
            totalDistanceKm: 21,
            vehicles,
            spillPackageIds: Array.from({ length: 12 }, (_, index) => `SPILL${index + 1}`),
          },
          warnings: ["Ola Maps returned a vehicle without an assigned route."],
        },
      },
    ]);

    expect(html).toContain("6 vehicles");
    expect(html).toContain("21.00 km total");
    expect(html).toContain("V1");
    expect(html).toContain("V6");
    expect(html).toContain("off duty");
    expect(html).toContain("P1");
    expect(html).toContain("P12");
    expect(html).toContain("Warehouse");
    expect(html).toContain("Customer 6");
    expect(html).toContain("2.40 km");
    expect(html).toContain("10 min");
    expect(html).toContain("Ola Maps returned a vehicle without an assigned route.");
    expect(html).toContain("Unassigned packages (12)");
    expect(html).toContain("and 2 more");
    expect(html).not.toContain("No vehicle assignments were returned.");
  });

  it("renders Fleet Planner empty and unassigned states honestly", () => {
    const html = renderAssistant([
      {
        type: "tool-fleet_planner",
        toolCallId: "call-fleet-empty",
        state: "output-available",
        output: {
          data: {
            strategy: "fair",
            totalDistanceKm: null,
            vehicles: [
              {
                id: "V1",
                capacityKg: 100,
                remainingCapacityKg: 100,
                onDuty: true,
                distanceMeters: 0,
                overviewPolyline: null,
                legs: [],
              },
            ],
            spillPackageIds: ["P1"],
          },
          warnings: [],
        },
      },
    ]);
    expect(html).toContain("No route was assigned to this vehicle.");
    expect(html).toContain("Unassigned packages (1): P1");
    expect(html).toContain("1 vehicle");
  });

  it("still renders usable route metrics for a successful call", () => {
    const html = renderAssistant([
      {
        type: "tool-get_directions",
        toolCallId: "call-4",
        state: "output-available",
        output: directionsOutput,
      },
    ]);
    expect(html).toContain("1.52 km");
    expect(html).toContain("5 min");
    expect(html).not.toContain('role="alert"');
  });
});
