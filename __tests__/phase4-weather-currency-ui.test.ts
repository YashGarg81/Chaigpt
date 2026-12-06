import { describe, expect, it } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatMessages } from "@/features/conversation/components/chat-messages";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";

type ToolPart = {
  type: string;
  toolCallId?: string;
  state?: string;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
};

function renderAssistant(parts: ToolPart[]): string {
  return renderToStaticMarkup(
    React.createElement(ChatMessages, {
      status: "ready",
      messages: [{ id: "assistant-weather", role: "assistant", parts: parts as never }],
    })
  );
}

function weatherOutput(current: Record<string, unknown>, extra?: Record<string, unknown>) {
  return {
    provider: "open-meteo",
    operation: "forecast",
    data: {
      latitude: 12.9716,
      longitude: 77.5946,
      timezone: "Asia/Kolkata",
      current,
      hourly: [
        {
          time: "2026-01-01T13:00:00+05:30",
          temperatureC: 24.5,
          precipitationMm: 0.2,
          precipitationProbability: 35,
          weatherCode: 3,
        },
        {
          time: "2026-01-01T14:00:00+05:30",
          temperatureC: 25.1,
          precipitationMm: null,
          precipitationProbability: 80,
          weatherCode: 61,
        },
      ],
      daily: [
        {
          date: "2026-01-01",
          tempMaxC: 27.2,
          tempMinC: 16.4,
          precipitationProbabilityMax: 60,
          snowfallSumCm: null,
          weatherCode: 61,
        },
      ],
      ...extra,
    },
    source: { name: "Open-Meteo", url: "https://open-meteo.com/en/docs", license: "CC BY 4.0" },
    retrievedAt: "2026-01-01T08:30:00.000Z",
    freshness: "forecast",
    cacheStatus: "MISS",
    warnings: ["Open-Meteo free hosted API is restricted to non-commercial use."],
  };
}

describe("Phase 4-W: weather and currency presentation", () => {
  it("renders current conditions, observation time, attribution, and hourly probability separately from amount", () => {
    const html = renderAssistant([
      {
        type: "tool-get_weather",
        toolCallId: "w1",
        state: "output-available",
        input: { latitude: 12.9716, longitude: 77.5946 },
        output: weatherOutput({
          time: "2026-01-01T12:00:00+05:30",
          temperatureC: 23.4,
          feelsLikeC: 24.1,
          humidityPercent: 61,
          windSpeedKmh: 12.5,
          windDirectionDeg: 210,
          precipitationMm: 0,
          snowfallCm: null,
          cloudCoverPercent: 40,
          weatherCode: 2,
        }),
      },
    ]);

    expect(html).toContain("Weather");
    expect(html).toContain("23.4°C");
    expect(html).toContain("Partly cloudy");
    expect(html).toContain("Feels like");
    expect(html).toContain("24.1°C");
    expect(html).toContain("Observed 12:00");
    expect(html).toContain("Asia/Kolkata");
    expect(html).toContain("Rain chance 35%");
    expect(html).toContain("Rain chance 80%");
    expect(html).toContain("Open-Meteo");
    expect(html).toContain("2026-01-01 08:30 UTC");
    expect(html).toContain("non-commercial");
    // Precipitation amount and probability must never be conflated.
    expect(html).toContain("0 mm");
    expect(html).not.toContain("0 mm rain chance");
  });

  it("marks missing measurements as unavailable instead of inventing values", () => {
    const html = renderAssistant([
      {
        type: "tool-get_weather",
        toolCallId: "w2",
        state: "output-available",
        input: {},
        output: weatherOutput({
          time: "2026-01-01T12:00:00+05:30",
          temperatureC: 23.4,
          feelsLikeC: null,
          humidityPercent: null,
          windSpeedKmh: null,
          windDirectionDeg: null,
          precipitationMm: null,
          snowfallCm: null,
          cloudCoverPercent: null,
          weatherCode: null,
        }),
      },
    ]);

    expect(html).toContain("Unavailable");
    expect(html).not.toContain("0°C");
  });

  it("preserves and labels multiple geocoding candidates instead of silently choosing one", () => {
    const html = renderAssistant([
      {
        type: "tool-geocode_weather_location",
        toolCallId: "g1",
        state: "output-available",
        input: { name: "Springfield" },
        output: {
          provider: "open-meteo",
          operation: "geocoding",
          data: {
            query: "Springfield",
            ambiguous: true,
            matches: [
              { name: "Springfield", country: "United States", admin1: "Illinois", latitude: 39.8017, longitude: -89.6437, timezone: "America/Chicago" },
              { name: "Springfield", country: "United States", admin1: "Missouri", latitude: 37.2153, longitude: -93.2982, timezone: "America/Chicago" },
            ],
          },
          source: { name: "Open-Meteo Geocoding", url: "https://open-meteo.com/en/docs/geocoding-api" },
          retrievedAt: "2026-01-01T08:30:00.000Z",
          freshness: "live",
          cacheStatus: "MISS",
          warnings: [],
        },
      },
    ]);

    expect(html).toContain("Location match");
    expect(html).toContain("Illinois");
    expect(html).toContain("Missouri");
    expect(html).toContain("39.8017, -89.6437");
    expect(html).toContain("Confirm which one you mean");
  });

  it("renders an explicit no-match state for a location lookup", () => {
    const html = renderAssistant([
      {
        type: "tool-geocode_weather_location",
        toolCallId: "g2",
        state: "output-available",
        input: { name: "Xyzzyq" },
        output: {
          provider: "open-meteo",
          operation: "geocoding",
          data: { query: "Xyzzyq", ambiguous: false, matches: [] },
          source: { name: "Open-Meteo Geocoding" },
          retrievedAt: "2026-01-01T08:30:00.000Z",
          freshness: "live",
          cacheStatus: "MISS",
          warnings: [],
        },
      },
    ]);

    expect(html).toContain("No location matched this name");
  });

  it("renders the conversion amount, rate, rate date, and reference-rate warning", () => {
    const html = renderAssistant([
      {
        type: "tool-convert_currency",
        toolCallId: "c1",
        state: "output-available",
        input: { from: "USD", to: "INR", amount: 100 },
        output: {
          provider: "frankfurter",
          operation: "latest",
          data: {
            base: "USD",
            target: "INR",
            amount: 100,
            rate: 83.456,
            convertedAmount: 8345.6,
            formattedAmount: "₹8,345.60",
            rateDate: "2026-01-01",
          },
          source: { name: "Frankfurter (blended reference rates)", url: "https://frankfurter.dev/" },
          retrievedAt: "2026-01-01T08:30:00.000Z",
          freshness: "reference",
          cacheStatus: "MISS",
          warnings: ["Frankfurter provides reference rates, not live intraday FX trading prices."],
        },
      },
    ]);

    expect(html).toContain("Currency conversion");
    expect(html).toContain("100.00 USD");
    expect(html).toContain("1 USD = 83.456 INR");
    expect(html).toContain("Rate date");
    expect(html).toContain("2026-01-01");
    expect(html).toContain("Reference data");
    expect(html).toContain("not live intraday FX trading prices");
  });

  it("surfaces an explicit provider error and fabricates no result", () => {
    const html = renderAssistant([
      {
        type: "tool-get_weather",
        toolCallId: "e1",
        state: "output-available",
        input: {},
        output: {
          error: "Weather provider is temporarily unavailable",
          doNotFabricate: true,
        },
      },
    ]);

    expect(html).toContain("Weather unavailable");
    expect(html).toContain("temporarily unavailable");
    expect(html).toContain("No result was generated or estimated");
  });

  it("shows a loading state while a weather tool result is still streaming", () => {
    const html = renderAssistant([
      {
        type: "tool-get_weather",
        toolCallId: "loading",
        state: "input-available",
        input: { latitude: 12.97, longitude: 77.59 },
      },
    ]);

    expect(html).toContain("Fetching weather");
    expect(html).toContain("aria-busy");
  });

  it("does not advertise unverified Ola Maps capabilities as working tools", () => {
    const names = Object.keys(getRegisteredChatTools());
    expect(names).toContain("street_view");
    expect(names).not.toContain("advanced_search_places");
    expect(names).toContain("advanced_place_details");
    expect(names).toContain("search_places");
    expect(names).toContain("nearby_places");
    expect(names).toContain("get_directions");
  });
});
