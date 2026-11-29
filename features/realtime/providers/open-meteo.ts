import { PROVIDER_POLICIES } from "@/features/tools/utils/provider-policy";
import { buildRealtimeCacheKey, withRealtimeCache } from "../cache";
import { executeGuardedProviderGetJson } from "../http";
import {
  RealtimeProviderError,
  type NormalizedRealtimeResult,
  type RealtimeProviderRequest,
} from "../types";

const OPEN_METEO_HOST = "api.open-meteo.com";
const OPEN_METEO_GEOCODING_HOST = "geocoding-api.open-meteo.com";
const WEATHER_CACHE_TTL_SECONDS = 600;
const GEOCODE_CACHE_TTL_SECONDS = 86_400;

export function describeWmoWeatherCode(code: number | null): string {
  if (code === null) return "Unknown";
  const map: Record<number, string> = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
  };
  return map[code] ?? `WMO code ${code}`;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function percentage(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && number >= 0 && number <= 100 ? number : null;
}

function nonNegativeNumber(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && number >= 0 ? number : null;
}

function directionDegrees(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && number >= 0 && number < 360 ? number : null;
}

function weatherCode(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && Number.isInteger(number) ? number : null;
}

export interface GeocodedLocationMatch {
  name: string;
  country: string;
  admin1: string | null;
  latitude: number;
  longitude: number;
  timezone: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeOpenMeteoGeocodingResponse(
  raw: unknown,
  query: string
): { query: string; matches: GeocodedLocationMatch[]; ambiguous: boolean } {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.results)
  ) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "open-meteo",
      "Invalid geocoding response from Open-Meteo"
    );
  }

  const matches = raw.results.map((result): GeocodedLocationMatch => {
    if (!isRecord(result)) {
      throw new RealtimeProviderError(
        "INVALID_RESPONSE",
        "open-meteo",
        "Invalid location result from Open-Meteo"
      );
    }

    const latitude = finiteNumber(result.latitude);
    const longitude = finiteNumber(result.longitude);
    const name = typeof result.name === "string" ? result.name.trim() : "";
    const timezone =
      typeof result.timezone === "string" && result.timezone.trim()
        ? result.timezone.trim()
        : null;

    if (
      !name ||
      latitude === null ||
      latitude < -90 ||
      latitude > 90 ||
      longitude === null ||
      longitude < -180 ||
      longitude > 180 ||
      (timezone !== null && !isValidTimezone(timezone))
    ) {
      throw new RealtimeProviderError(
        "INVALID_RESPONSE",
        "open-meteo",
        "Invalid location fields in Open-Meteo geocoding response"
      );
    }

    return {
      name,
      country: typeof result.country === "string" ? result.country : "",
      admin1: typeof result.admin1 === "string" ? result.admin1 : null,
      latitude,
      longitude,
      timezone,
    };
  });

  return { query, matches, ambiguous: matches.length > 1 };
}

function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export async function geocodeWeatherLocation(
  name: string,
  count: number | undefined,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ query: string; matches: GeocodedLocationMatch[]; ambiguous: boolean }>> {
  const clean = typeof name === "string" ? name.trim().slice(0, 120) : "";
  if (!clean) {
    throw new RealtimeProviderError("INVALID_INPUT", "open-meteo", "Location name is required", {
      transient: false,
    });
  }
  const limit = count ?? 5;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "open-meteo",
      "Geocoding result count must be an integer from 1 to 10",
      { transient: false }
    );
  }
  const cacheKey = buildRealtimeCacheKey("open-meteo", "geocode", "public", {
    name: clean.toLowerCase(),
    limit,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache(
    cacheKey,
    GEOCODE_CACHE_TTL_SECONDS,
    async () => {
      const params = new URLSearchParams({ name: clean, count: String(limit), language: "en", format: "json" });
      const raw = await executeGuardedProviderGetJson<unknown>({
        policy: PROVIDER_POLICIES["open-meteo"],
        operation: "geocode",
        url: `https://${OPEN_METEO_GEOCODING_HOST}/v1/search?${params.toString()}`,
        allowedHostnames: [OPEN_METEO_GEOCODING_HOST],
        ctx,
      });
      return normalizeOpenMeteoGeocodingResponse(raw, clean);
    }
  );

  return {
    provider: "open-meteo",
    operation: "geocode",
    data: value,
    source: {
      name: "Open-Meteo Geocoding API",
      url: "https://open-meteo.com/en/docs/geocoding-api",
      license: "CC BY 4.0 (free hosted API is non-commercial only)",
    },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "reference",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings: value.ambiguous ? ["Multiple plausible locations matched; confirm the intended city/region."] : [],
  };
}

export interface WeatherQueryInput {
  latitude: number;
  longitude: number;
  timezone?: string;
  forecastDays?: number;
}

export interface NormalizedWeatherData {
  latitude: number;
  longitude: number;
  timezone: string;
  current: {
    time: string;
    temperatureC: number;
    feelsLikeC: number | null;
    humidityPercent: number | null;
    windSpeedKmh: number | null;
    windDirectionDeg: number | null;
    precipitationMm: number | null;
    snowfallCm: number | null;
    cloudCoverPercent: number | null;
    weatherCode: number | null;
  };
  daily: Array<{
    date: string;
    tempMaxC: number | null;
    tempMinC: number | null;
    precipitationSumMm: number | null;
    precipitationProbabilityMax: number | null;
    snowfallSumCm: number | null;
    sunrise: string | null;
    sunset: string | null;
    weatherCode: number | null;
  }>;
  hourly: Array<{
    time: string;
    temperatureC: number | null;
    apparentTemperatureC: number | null;
    humidityPercent: number | null;
    windSpeedKmh: number | null;
    windDirectionDeg: number | null;
    precipitationMm: number | null;
    precipitationProbability: number | null;
    snowfallCm: number | null;
    cloudCoverPercent: number | null;
    weatherCode: number | null;
  }>;
}

export interface OpenMeteoApiResponse {
  latitude?: number;
  longitude?: number;
  timezone?: string;
  current?: {
    time?: number;
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    precipitation?: number;
    snowfall?: number;
    cloud_cover?: number;
    weather_code?: number;
  };
  daily?: {
    time?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_sum?: number[];
    precipitation_probability_max?: number[];
    snowfall_sum?: number[];
    sunrise?: number[];
    sunset?: number[];
    weather_code?: number[];
  };
  hourly?: {
    time?: number[];
    temperature_2m?: number[];
    apparent_temperature?: number[];
    relative_humidity_2m?: number[];
    wind_speed_10m?: number[];
    wind_direction_10m?: number[];
    precipitation?: number[];
    precipitation_probability?: number[];
    snowfall?: number[];
    cloud_cover?: number[];
    weather_code?: number[];
  };
}

function formatLocalTimestamp(timestamp: unknown, timezone: string): string {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "open-meteo",
      "Invalid timestamp in Open-Meteo response"
    );
  }
  const date = new Date(timestamp * 1000);
  if (!Number.isFinite(date.getTime())) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "open-meteo",
      "Invalid timestamp in Open-Meteo response"
    );
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  const hour = part("hour");
  const minute = part("minute");
  const second = part("second");
  const offset = part("timeZoneName");

  if (!year || !month || !day || !hour || !minute || !second || !offset) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "open-meteo",
      "Could not normalize Open-Meteo timestamp"
    );
  }

  const isoOffset =
    offset === "GMT" ? "Z" : offset.startsWith("GMT") ? offset.slice(3) : "";
  if (!isoOffset) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "open-meteo",
      "Could not determine Open-Meteo timestamp offset"
    );
  }
  return `${year}-${month}-${day}T${hour}:${minute}:${second}${isoOffset}`;
}

function formatLocalDate(timestamp: unknown, timezone: string): string {
  return formatLocalTimestamp(timestamp, timezone).slice(0, 10);
}

export function normalizeOpenMeteoResponse(
  raw: OpenMeteoApiResponse | null | undefined,
  input: WeatherQueryInput,
  requestedTimezone: string
): NormalizedWeatherData {
  const current = raw?.current;
  const currentTemperature = finiteNumber(current?.temperature_2m);
  if (
    !current ||
    currentTemperature === null ||
    typeof current.time !== "number" ||
    !Number.isFinite(current.time)
  ) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "open-meteo",
      "Missing current weather data or observation time in Open-Meteo response"
    );
  }

  const responseTimezone =
    typeof raw.timezone === "string" ? raw.timezone.trim() : "";
  const timezone = responseTimezone || requestedTimezone;
  if (
    timezone === "auto" ||
    !isValidTimezone(timezone) ||
    (responseTimezone.length > 0 && !isValidTimezone(responseTimezone))
  ) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "open-meteo",
      "Missing or invalid timezone in Open-Meteo response"
    );
  }

  const dailyTimes = Array.isArray(raw.daily?.time) ? raw.daily.time : [];
  const daily = dailyTimes
    .map((timestamp, idx) => {
      return {
        date: formatLocalDate(timestamp, timezone),
        tempMaxC: finiteNumber(raw.daily?.temperature_2m_max?.[idx]),
        tempMinC: finiteNumber(raw.daily?.temperature_2m_min?.[idx]),
        precipitationSumMm: nonNegativeNumber(raw.daily?.precipitation_sum?.[idx]),
        precipitationProbabilityMax: percentage(
          raw.daily?.precipitation_probability_max?.[idx]
        ),
        snowfallSumCm: nonNegativeNumber(raw.daily?.snowfall_sum?.[idx]),
        sunrise:
          typeof raw.daily?.sunrise?.[idx] === "number"
            ? formatLocalTimestamp(raw.daily.sunrise[idx], timezone)
            : null,
        sunset:
          typeof raw.daily?.sunset?.[idx] === "number"
            ? formatLocalTimestamp(raw.daily.sunset[idx], timezone)
            : null,
        weatherCode: weatherCode(raw.daily?.weather_code?.[idx]),
      };
    });

  const hourlyTimes = Array.isArray(raw.hourly?.time) ? raw.hourly.time : [];
  const currentHour = current.time;
  const firstFutureHour = hourlyTimes.findIndex(
    (time) => typeof time === "number" && Number.isFinite(time) && time >= currentHour
  );
  const hourly =
    firstFutureHour < 0
      ? []
      : hourlyTimes
          .slice(firstFutureHour, firstFutureHour + 24)
          .map((timestamp, offset) => {
            const idx = firstFutureHour + offset;
            return {
              time: formatLocalTimestamp(timestamp, timezone),
              temperatureC: finiteNumber(raw.hourly?.temperature_2m?.[idx]),
              apparentTemperatureC: finiteNumber(
                raw.hourly?.apparent_temperature?.[idx]
              ),
              humidityPercent: percentage(
                raw.hourly?.relative_humidity_2m?.[idx]
              ),
              windSpeedKmh: nonNegativeNumber(raw.hourly?.wind_speed_10m?.[idx]),
              windDirectionDeg: directionDegrees(
                raw.hourly?.wind_direction_10m?.[idx]
              ),
              precipitationMm: nonNegativeNumber(raw.hourly?.precipitation?.[idx]),
              precipitationProbability: percentage(
                raw.hourly?.precipitation_probability?.[idx]
              ),
              snowfallCm: nonNegativeNumber(raw.hourly?.snowfall?.[idx]),
              cloudCoverPercent: percentage(raw.hourly?.cloud_cover?.[idx]),
              weatherCode: weatherCode(raw.hourly?.weather_code?.[idx]),
            };
          });

  const latitude = finiteNumber(raw.latitude);
  const longitude = finiteNumber(raw.longitude);
  if (
    (latitude !== null && (latitude < -90 || latitude > 90)) ||
    (longitude !== null && (longitude < -180 || longitude > 180))
  ) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "open-meteo",
      "Invalid coordinates in Open-Meteo response"
    );
  }
  return {
    latitude: latitude ?? input.latitude,
    longitude: longitude ?? input.longitude,
    timezone,
    current: {
      time: formatLocalTimestamp(current.time, timezone),
      temperatureC: currentTemperature,
      feelsLikeC: finiteNumber(current.apparent_temperature),
      humidityPercent: percentage(current.relative_humidity_2m),
      windSpeedKmh: nonNegativeNumber(current.wind_speed_10m),
      windDirectionDeg: directionDegrees(current.wind_direction_10m),
      precipitationMm: nonNegativeNumber(current.precipitation),
      snowfallCm: nonNegativeNumber(current.snowfall),
      cloudCoverPercent: percentage(current.cloud_cover),
      weatherCode: weatherCode(current.weather_code),
    },
    daily,
    hourly,
  };
}

export async function getOpenMeteoWeather(
  input: WeatherQueryInput,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<NormalizedWeatherData>> {
  if (
    typeof input.latitude !== "number" ||
    !Number.isFinite(input.latitude) ||
    input.latitude < -90 ||
    input.latitude > 90
  ) {
    throw new RealtimeProviderError("INVALID_INPUT", "open-meteo", "Invalid latitude (-90 to 90)");
  }
  if (
    typeof input.longitude !== "number" ||
    !Number.isFinite(input.longitude) ||
    input.longitude < -180 ||
    input.longitude > 180
  ) {
    throw new RealtimeProviderError("INVALID_INPUT", "open-meteo", "Invalid longitude (-180 to 180)");
  }

  if (
    input.timezone !== undefined &&
    (typeof input.timezone !== "string" || !input.timezone.trim())
  ) {
    throw new RealtimeProviderError("INVALID_INPUT", "open-meteo", "Invalid timezone");
  }
  const timezone = input.timezone?.trim() ?? "auto";
  if (timezone !== "auto") {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    } catch {
      throw new RealtimeProviderError(
        "INVALID_INPUT",
        "open-meteo",
        "Timezone must be 'auto' or a valid IANA timezone"
      );
    }
  }
  const forecastDays = input.forecastDays ?? 3;
  if (!Number.isInteger(forecastDays) || forecastDays < 1 || forecastDays > 7) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "open-meteo",
      "Forecast days must be an integer from 1 to 7"
    );
  }
  const cacheKey = buildRealtimeCacheKey("open-meteo", "forecast", "public", {
    apiVersion: 2,
    lat: input.latitude,
    lon: input.longitude,
    timezone,
    forecastDays,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache<NormalizedWeatherData>(
    cacheKey,
    WEATHER_CACHE_TTL_SECONDS,
    async () => {
      const params = new URLSearchParams({
        latitude: String(input.latitude),
        longitude: String(input.longitude),
        timezone,
        timeformat: "unixtime",
        forecast_days: String(forecastDays),
        current:
          "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,precipitation,snowfall,cloud_cover,weather_code",
        hourly:
          "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,precipitation,precipitation_probability,snowfall,cloud_cover,weather_code",
        daily:
          "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,snowfall_sum,sunrise,sunset,weather_code",
      });
      const url = `https://${OPEN_METEO_HOST}/v1/forecast?${params.toString()}`;
      const raw = await executeGuardedProviderGetJson<OpenMeteoApiResponse>({
        policy: PROVIDER_POLICIES["open-meteo"],
        operation: "forecast",
        url,
        allowedHostnames: [OPEN_METEO_HOST],
        ctx,
      });

      return normalizeOpenMeteoResponse(raw, input, timezone);
    }
  );

  return {
    provider: "open-meteo",
    operation: "forecast",
    data: value,
    source: {
      name: "Open-Meteo",
      url: "https://open-meteo.com/en/docs",
      license: "CC BY 4.0 (free hosted API is non-commercial only)",
    },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "forecast",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings: [
      "Open-Meteo free hosted API is restricted to non-commercial use.",
    ],
  };
}
