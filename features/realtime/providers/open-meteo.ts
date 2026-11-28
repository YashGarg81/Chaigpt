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
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    95: "Thunderstorm",
  };
  return map[code] ?? `WMO code ${code}`;
}

export interface GeocodedLocationMatch {
  name: string;
  country: string;
  admin1: string | null;
  latitude: number;
  longitude: number;
  timezone: string | null;
}

export async function geocodeWeatherLocation(
  name: string,
  count: number,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<{ query: string; matches: GeocodedLocationMatch[]; ambiguous: boolean }>> {
  const clean = typeof name === "string" ? name.trim().slice(0, 120) : "";
  if (!clean) {
    throw new RealtimeProviderError("INVALID_INPUT", "open-meteo", "Location name is required", {
      transient: false,
    });
  }
  const limit = Math.min(10, Math.max(1, Math.floor(count || 5)));
  const cacheKey = buildRealtimeCacheKey("open-meteo", "geocode", "public", {
    name: clean.toLowerCase(),
    limit,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache(
    cacheKey,
    GEOCODE_CACHE_TTL_SECONDS,
    async () => {
      const params = new URLSearchParams({ name: clean, count: String(limit), language: "en", format: "json" });
      const raw = await executeGuardedProviderGetJson<{
        results?: Array<{
          name?: string;
          country?: string;
          admin1?: string;
          latitude?: number;
          longitude?: number;
          timezone?: string;
        }>;
      }>({
        policy: PROVIDER_POLICIES["open-meteo"],
        operation: "geocode",
        url: `https://${OPEN_METEO_GEOCODING_HOST}/v1/search?${params.toString()}`,
        allowedHostnames: [OPEN_METEO_GEOCODING_HOST],
        ctx,
      });

      const matches: GeocodedLocationMatch[] = (raw?.results ?? [])
        .filter((r) => typeof r.latitude === "number" && typeof r.longitude === "number")
        .map((r) => ({
          name: r.name ?? clean,
          country: r.country ?? "",
          admin1: r.admin1 ?? null,
          latitude: r.latitude!,
          longitude: r.longitude!,
          timezone: r.timezone ?? null,
        }));

      return { query: clean, matches, ambiguous: matches.length > 1 };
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
    weatherCode: number | null;
  };
  daily: Array<{
    date: string;
    tempMaxC: number | null;
    tempMinC: number | null;
    precipitationSumMm: number | null;
    precipitationProbabilityMax: number | null;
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
    weatherCode: number | null;
  }>;
}

interface OpenMeteoApiResponse {
  latitude?: number;
  longitude?: number;
  timezone?: string;
  current?: {
    time?: string;
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    precipitation?: number;
    weather_code?: number;
  };
  daily?: {
    time?: string[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_sum?: number[];
    precipitation_probability_max?: number[];
    sunrise?: string[];
    sunset?: string[];
    weather_code?: number[];
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    apparent_temperature?: number[];
    relative_humidity_2m?: number[];
    wind_speed_10m?: number[];
    wind_direction_10m?: number[];
    precipitation?: number[];
    precipitation_probability?: number[];
    weather_code?: number[];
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

  const timezone = (input.timezone ?? "auto").trim() || "auto";
  const forecastDays = Math.min(7, Math.max(1, Math.floor(input.forecastDays ?? 3)));
  const cacheKey = buildRealtimeCacheKey("open-meteo", "forecast", "public", {
    lat: Number(input.latitude.toFixed(3)),
    lon: Number(input.longitude.toFixed(3)),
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
        forecast_days: String(forecastDays),
        current:
          "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,precipitation,weather_code",
        hourly:
          "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,precipitation,precipitation_probability,weather_code",
        daily:
          "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,sunrise,sunset,weather_code",
      });
      const url = `https://${OPEN_METEO_HOST}/v1/forecast?${params.toString()}`;
      const raw = await executeGuardedProviderGetJson<OpenMeteoApiResponse>({
        policy: PROVIDER_POLICIES["open-meteo"],
        operation: "forecast",
        url,
        allowedHostnames: [OPEN_METEO_HOST],
        ctx,
      });

      if (!raw || !raw.current || typeof raw.current.temperature_2m !== "number") {
        throw new RealtimeProviderError(
          "INVALID_RESPONSE",
          "open-meteo",
          "Missing current weather data in Open-Meteo response"
        );
      }

      const days = raw.daily?.time ?? [];
      const daily = days.map((date, idx) => ({
        date,
        tempMaxC: raw.daily?.temperature_2m_max?.[idx] ?? null,
        tempMinC: raw.daily?.temperature_2m_min?.[idx] ?? null,
        precipitationSumMm: raw.daily?.precipitation_sum?.[idx] ?? null,
        precipitationProbabilityMax: raw.daily?.precipitation_probability_max?.[idx] ?? null,
        sunrise: raw.daily?.sunrise?.[idx] ?? null,
        sunset: raw.daily?.sunset?.[idx] ?? null,
        weatherCode: raw.daily?.weather_code?.[idx] ?? null,
      }));

      const hours = (raw.hourly?.time ?? []).slice(0, 24);
      const hourly = hours.map((time, idx) => ({
        time,
        temperatureC: raw.hourly?.temperature_2m?.[idx] ?? null,
        apparentTemperatureC: raw.hourly?.apparent_temperature?.[idx] ?? null,
        humidityPercent: raw.hourly?.relative_humidity_2m?.[idx] ?? null,
        windSpeedKmh: raw.hourly?.wind_speed_10m?.[idx] ?? null,
        windDirectionDeg: raw.hourly?.wind_direction_10m?.[idx] ?? null,
        precipitationMm: raw.hourly?.precipitation?.[idx] ?? null,
        precipitationProbability: raw.hourly?.precipitation_probability?.[idx] ?? null,
        weatherCode: raw.hourly?.weather_code?.[idx] ?? null,
      }));

      return {
        latitude: raw.latitude ?? input.latitude,
        longitude: raw.longitude ?? input.longitude,
        timezone: raw.timezone ?? timezone,
        current: {
          time: raw.current.time ?? new Date().toISOString(),
          temperatureC: raw.current.temperature_2m,
          feelsLikeC: raw.current.apparent_temperature ?? null,
          humidityPercent: raw.current.relative_humidity_2m ?? null,
          windSpeedKmh: raw.current.wind_speed_10m ?? null,
          windDirectionDeg: raw.current.wind_direction_10m ?? null,
          precipitationMm: raw.current.precipitation ?? null,
          weatherCode: raw.current.weather_code ?? null,
        },
        daily,
        hourly,
      };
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
