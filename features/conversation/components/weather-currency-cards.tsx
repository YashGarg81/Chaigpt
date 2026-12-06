"use client";

import * as React from "react";
import type { UIMessage } from "ai";
import { describeWmoWeatherCode } from "@/features/realtime/utils/weather-codes";

/** Tool names whose results are rendered as weather/currency cards (Phase 4-W). */
const WEATHER_CURRENCY_TOOLS = [
  "geocode_weather_location",
  "get_weather",
  "convert_currency",
] as const;

const MAX_HOURLY_ROWS = 8;
const MAX_DAILY_ROWS = 7;
const MAX_ERROR_CHARS = 300;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function formatNumber(value: number | null, unit: string, digits = 0): string {
  if (value === null) return "Unavailable";
  return `${value.toFixed(digits)}${unit}`;
}

function formatClock(isoLocal: string | null): string {
  // Provider timestamps are already normalised to the location timezone, so
  // slice them instead of re-parsing (parsing would shift them into viewer time).
  if (!isoLocal || isoLocal.length < 16) return "Unavailable";
  return isoLocal.slice(11, 16);
}

function formatDay(isoDate: string | null): string {
  if (!isoDate || isoDate.length < 10) return "Unavailable";
  return isoDate.slice(0, 10);
}

function formatAccessed(retrievedAt: string | null): string | null {
  if (!retrievedAt || retrievedAt.length < 16) return null;
  return retrievedAt.slice(0, 16).replace("T", " ") + " UTC";
}

const FRESHNESS_LABELS: Record<string, string> = {
  live: "Live",
  cached: "Cached",
  forecast: "Forecast",
  reference: "Reference data",
};

function freshLabel(freshness: string | null): string | null {
  if (!freshness) return null;
  return FRESHNESS_LABELS[freshness] ?? freshness;
}

function Card({
  title,
  badge,
  children,
  footer,
}: {
  title: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="mb-3 overflow-hidden rounded-lg border bg-card p-3 text-card-foreground"
    >
      <header className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-foreground">{title}</h3>
        {badge}
      </header>
      {children}
      {footer ? (
        <footer className="mt-2 border-t pt-2 text-[11px] text-muted-foreground">{footer}</footer>
      ) : null}
    </section>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
      {children}
    </span>
  );
}

function Unavailable() {
  return <span className="text-muted-foreground italic">Unavailable</span>;
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium text-foreground">{value}</dd>
    </div>
  );
}

function ValueOrUnavailable({ value, unit, digits = 0 }: { value: number | null; unit: string; digits?: number }) {
  if (value === null) return <Unavailable />;
  return <>{formatNumber(value, unit, digits)}</>;
}

function Attribution({
  source,
  license,
  warnings,
  retrievedAt,
}: {
  source: string | null;
  license: string | null;
  warnings: string[];
  retrievedAt: string | null;
}) {
  const accessed = formatAccessed(retrievedAt);
  return (
    <div className="space-y-1">
      <p>
        Source: {source ?? "Provider"}
        {accessed ? ` · Accessed ${accessed}` : ""}
      </p>
      {license ? <p>{license}</p> : null}
      {warnings.map((warning, index) => (
        <p key={index} className="text-amber-600 dark:text-amber-400">
          {warning}
        </p>
      ))}
    </div>
  );
}

function readEnvelope(output: Record<string, unknown>) {
  const data = isRecord(output.data) ? output.data : null;
  const source = isRecord(output.source) ? output.source : null;
  const warnings = Array.isArray(output.warnings)
    ? output.warnings.filter((value): value is string => typeof value === "string")
    : [];
  return {
    data,
    sourceName: text(source?.name),
    license: text(source?.license),
    warnings,
    retrievedAt: text(output.retrievedAt),
    freshness: text(output.freshness),
  };
}
function GeocodeCard({
  envelope,
  query,
}: {
  envelope: ReturnType<typeof readEnvelope>;
  query: string | null;
}) {
  const matches = Array.isArray(envelope.data?.matches)
    ? envelope.data.matches.filter(isRecord)
    : [];
  const ambiguous = envelope.data?.ambiguous === true || matches.length > 1;

  return (
    <Card
      title="Location match"
      badge={<Badge>{freshLabel(envelope.freshness) ?? "Geocoding"}</Badge>}
      footer={
        <Attribution
          source={envelope.sourceName}
          license={envelope.license}
          warnings={envelope.warnings}
          retrievedAt={envelope.retrievedAt}
        />
      }
    >
      {query ? (
        <p className="mb-2 text-xs text-muted-foreground">
          Matches for <span className="font-medium text-foreground">{query}</span>
        </p>
      ) : null}
      {ambiguous ? (
        <p className="mb-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-700 dark:text-amber-300">
          Multiple plausible locations matched. Confirm which one you mean before asking for weather — none was selected automatically.
        </p>
      ) : null}
      {matches.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No location matched this name. Try a more specific place or include the country/region.
        </p>
      ) : (
        <ul className="space-y-1.5 text-xs">
          {matches.slice(0, 10).map((match, index) => {
            const latitude = num(match.latitude);
            const longitude = num(match.longitude);
            const region = [text(match.admin1), text(match.country)].filter(Boolean).join(", ");
            return (
              <li key={index} className="rounded border bg-muted/30 px-2.5 py-1.5">
                <div className="font-medium text-foreground">
                  {text(match.name) ?? "Unnamed place"}
                  {region ? <span className="font-normal text-muted-foreground"> — {region}</span> : null}
                </div>
                <div className="text-muted-foreground">
                  {latitude !== null && longitude !== null ? (
                    <>
                      {latitude.toFixed(4)}, {longitude.toFixed(4)}
                      {text(match.timezone) ? ` · ${text(match.timezone)}` : ""}
                    </>
                  ) : (
                    <Unavailable />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function WeatherCard({ envelope }: { envelope: ReturnType<typeof readEnvelope> }) {
  const data = envelope.data;
  const current = isRecord(data?.current) ? data.current : null;
  if (!data || !current) return null;

  const timezone = text(data.timezone);
  const latitude = num(data.latitude);
  const longitude = num(data.longitude);
  const currentCode = num(current.weatherCode);
  const observationTime = text(current.time);

  const hourly = Array.isArray(data.hourly) ? data.hourly.filter(isRecord) : [];
  const upcomingHourly = hourly
    .filter((hour) => {
      const hourTime = text(hour.time);
      return hourTime !== null && (observationTime === null || hourTime >= observationTime);
    })
    .slice(0, MAX_HOURLY_ROWS);

  const daily = Array.isArray(data.daily) ? data.daily.filter(isRecord).slice(0, MAX_DAILY_ROWS) : [];

  return (
    <Card
      title="Weather"
      badge={
        <span className="flex items-center gap-1.5">
          {envelope.freshness ? <Badge>{freshLabel(envelope.freshness)}</Badge> : null}
          {timezone ? <Badge>{timezone}</Badge> : null}
        </span>
      }
      footer={
        <Attribution
          source={envelope.sourceName}
          license={envelope.license}
          warnings={envelope.warnings}
          retrievedAt={envelope.retrievedAt}
        />
      }
    >
      <p className="mb-2 text-xs text-muted-foreground">
        {latitude !== null && longitude !== null
          ? `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
          : "Coordinates unavailable"}
      </p>

      <div className="mb-3 flex items-center gap-3">
        <p className="text-2xl font-semibold text-foreground">
          {num(current.temperatureC) !== null ? formatNumber(num(current.temperatureC), "°C", 1) : <Unavailable />}
        </p>
        <div className="text-xs text-muted-foreground">
          <p className="font-medium text-foreground">
            {currentCode !== null ? describeWmoWeatherCode(currentCode) : <Unavailable />}
          </p>
          <p>
            Observed {formatClock(observationTime)}
            {timezone ? ` (${timezone})` : " (local)"}
          </p>
        </div>
      </div>

      <dl className="mb-3 grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
        <DetailRow label="Feels like" value={<ValueOrUnavailable value={num(current.feelsLikeC)} unit="°C" digits={1} />} />
        <DetailRow label="Humidity" value={<ValueOrUnavailable value={num(current.humidityPercent)} unit="%" />} />
        <DetailRow label="Wind" value={<ValueOrUnavailable value={num(current.windSpeedKmh)} unit=" km/h" />} />
        <DetailRow
          label="Wind direction"
          value={<ValueOrUnavailable value={num(current.windDirectionDeg)} unit="°" />}
        />
        <DetailRow label="Precipitation now" value={<ValueOrUnavailable value={num(current.precipitationMm)} unit=" mm" digits={1} />} />
        <DetailRow label="Snowfall now" value={<ValueOrUnavailable value={num(current.snowfallCm)} unit=" cm" digits={1} />} />
        <DetailRow label="Cloud cover" value={<ValueOrUnavailable value={num(current.cloudCoverPercent)} unit="%" />} />
      </dl>

      {upcomingHourly.length > 0 ? (
        <div className="mb-3">
          <h4 className="mb-1.5 text-xs font-medium text-foreground">Next hours</h4>
          <ul className="space-y-1 text-xs">
            {upcomingHourly.map((hour, index) => {
              const code = num(hour.weatherCode);
              const probability = num(hour.precipitationProbability);
              return (
                <li key={index} className="flex flex-wrap items-baseline justify-between gap-2 rounded border bg-muted/30 px-2.5 py-1">
                  <span className="font-medium text-foreground">{formatClock(text(hour.time))}</span>
                  <span className="text-muted-foreground">{code !== null ? describeWmoWeatherCode(code) : "Unavailable"}</span>
                  <span className="text-foreground">{formatNumber(num(hour.temperatureC), "°C", 1)}</span>
                  <span className="text-muted-foreground">
                    Rain chance {probability !== null ? `${probability}%` : "unavailable"}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {daily.length > 0 ? (
        <div>
          <h4 className="mb-1.5 text-xs font-medium text-foreground">Daily forecast</h4>
          <ul className="space-y-1 text-xs">
            {daily.map((day, index) => {
              const code = num(day.weatherCode);
              const high = num(day.tempMaxC);
              const low = num(day.tempMinC);
              const probability = num(day.precipitationProbabilityMax);
              const snowfall = num(day.snowfallSumCm);
              return (
                <li key={index} className="rounded border bg-muted/30 px-2.5 py-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium text-foreground">{formatDay(text(day.date))}</span>
                    <span className="text-muted-foreground">{code !== null ? describeWmoWeatherCode(code) : "Unavailable"}</span>
                    <span className="text-foreground">
                      {high !== null && low !== null ? `${low.toFixed(1)}° – ${high.toFixed(1)}°C` : "Unavailable"}
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    Rain chance {probability !== null ? `${probability}%` : "unavailable"}
                    {snowfall !== null ? ` · Snowfall ${snowfall.toFixed(1)} cm` : ""}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

function CurrencyCard({ envelope }: { envelope: ReturnType<typeof readEnvelope> }) {
  const data = envelope.data;
  if (!data) return null;

  const base = text(data.base);
  const target = text(data.target);
  const amount = num(data.amount);
  const rate = num(data.rate);
  const rateDate = text(data.rateDate);
  const formatted = text(data.formattedAmount);
  const converted = num(data.convertedAmount);

  return (
    <Card
      title="Currency conversion"
      badge={<Badge>{freshLabel(envelope.freshness) ?? "Reference data"}</Badge>}
      footer={
        <Attribution
          source={envelope.sourceName}
          license={envelope.license}
          warnings={envelope.warnings}
          retrievedAt={envelope.retrievedAt}
        />
      }
    >
      <p className="text-lg font-semibold text-foreground">
        {amount !== null && base ? `${amount.toFixed(2)} ${base}` : "Amount unavailable"}
        <span aria-hidden="true"> → </span>
        <span className="sr-only">converted to</span>
        {formatted ?? (converted !== null && target ? `${converted.toFixed(2)} ${target}` : "Unavailable")}
      </p>
      <dl className="mt-2 space-y-1 text-xs">
        <DetailRow
          label="Rate"
          value={
            rate !== null && base && target
              ? `1 ${base} = ${rate} ${target}`
              : <Unavailable />
          }
        />
        <DetailRow label="Rate date" value={rateDate ?? <Unavailable />} />
      </dl>
    </Card>
  );
}

function ErrorCard({ title, message }: { title: string; message: string | null }) {
  return (
    <section
      aria-label={title}
      className="mb-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-card-foreground"
    >
      <h3 className="mb-1 font-medium text-destructive">{title}</h3>
      <p className="text-muted-foreground">
        {message ?? "The provider did not return a usable result."}
      </p>
      <p className="mt-1 text-muted-foreground">No result was generated or estimated for this request.</p>
    </section>
  );
}

function LoadingCard({ title }: { title: string }) {
  return (
    <section
      aria-label={title}
      aria-busy="true"
      className="mb-3 flex items-center gap-2 rounded-lg border bg-card p-3 text-xs text-muted-foreground"
    >
      <span className="h-3 w-3 animate-pulse rounded-full bg-muted-foreground/40" aria-hidden="true" />
      <span>{title}</span>
    </section>
  );
}

function loadingTitle(toolName: string): string {
  if (toolName === "get_weather") return "Fetching weather…";
  if (toolName === "convert_currency") return "Converting currency…";
  return "Resolving location…";
}

function errorTitle(toolName: string): string {
  if (toolName === "get_weather") return "Weather unavailable";
  if (toolName === "convert_currency") return "Currency conversion unavailable";
  return "Location lookup failed";
}

/**
 * Renders Phase 4-W weather, geocoding, and currency tool results inside the
 * conversation. Returns null when the message carries no such tool output.
 */
export function renderWeatherCurrencyToolCards(message: UIMessage): React.ReactNode[] | null {
  if (message.role !== "assistant" || !Array.isArray(message.parts)) return null;
  const cards: React.ReactNode[] = [];

  for (let index = 0; index < message.parts.length; index++) {
    const part = message.parts[index] as Record<string, unknown>;
    const type = String(part?.type ?? "");
    const toolName =
      type === "dynamic-tool"
        ? String(part.toolName ?? "")
        : type.startsWith("tool-")
          ? type.slice(5)
          : "";
    if (!(WEATHER_CURRENCY_TOOLS as readonly string[]).includes(toolName)) continue;

    const output = isRecord(part.output) ? part.output : null;
    const errorText = text(output?.error) ?? text(part.errorText);
    if (errorText) {
      cards.push(
        <ErrorCard
          key={`weather-${index}`}
          title={errorTitle(toolName)}
          message={errorText.slice(0, MAX_ERROR_CHARS)}
        />
      );
      continue;
    }
    if (!output) {
      const state = String(part.state ?? "");
      if (state === "input-streaming" || state === "input-available" || state === "call") {
        cards.push(<LoadingCard key={`weather-${index}`} title={loadingTitle(toolName)} />);
      }
      continue;
    }

    const envelope = readEnvelope(output);
    if (toolName === "geocode_weather_location") {
      const input = isRecord(part.input) ? part.input : null;
      cards.push(
        <GeocodeCard
          key={`weather-${index}`}
          envelope={envelope}
          query={text(input?.name) ?? text(envelope.data?.query)}
        />
      );
      continue;
    }
    if (toolName === "get_weather") {
      const card = <WeatherCard key={`weather-${index}`} envelope={envelope} />;
      if (card) cards.push(card);
      continue;
    }
    const currencyCard = <CurrencyCard key={`weather-${index}`} envelope={envelope} />;
    if (currencyCard) cards.push(currencyCard);
  }

  return cards.length > 0 ? cards : null;
}
