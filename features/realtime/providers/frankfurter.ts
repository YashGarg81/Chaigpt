import { PROVIDER_POLICIES } from "@/features/tools/utils/provider-policy";
import { buildRealtimeCacheKey, withRealtimeCache } from "../cache";
import { executeGuardedProviderGetJson } from "../http";
import {
  RealtimeProviderError,
  type NormalizedRealtimeResult,
  type RealtimeProviderRequest,
} from "../types";

const FRANKFURTER_HOST = "api.frankfurter.dev";
const FX_CACHE_TTL_SECONDS = 3600;
const ISO_CURRENCY_RE = /^[A-Z]{3}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function decimalParts(value: number): { coefficient: bigint; scale: number } {
  const match = value.toString().toLowerCase().match(
    /^(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/
  );
  if (!match) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "frankfurter",
      "Amount or exchange rate is not a valid decimal"
    );
  }

  const fraction = match[2] ?? "";
  const exponent = Number(match[3] ?? 0);
  let coefficient = BigInt(`${match[1]}${fraction}`);
  let scale = fraction.length - exponent;
  if (scale < 0) {
    coefficient *= BigInt(10) ** BigInt(-scale);
    scale = 0;
  }
  return { coefficient, scale };
}

function multiplyDecimalStrings(amount: number, rate: number): string {
  const left = decimalParts(amount);
  const right = decimalParts(rate);
  const coefficient = left.coefficient * right.coefficient;
  const scale = left.scale + right.scale;
  const digits = coefficient.toString().padStart(scale + 1, "0");
  if (scale === 0) return digits;

  const integer = digits.slice(0, -scale);
  const fraction = digits.slice(-scale).replace(/0+$/, "");
  return fraction ? `${integer}.${fraction}` : integer;
}

export interface CurrencyQueryInput {
  from: string;
  to: string;
  amount?: number;
  date?: string; // YYYY-MM-DD for historical, omit for latest
}

export interface NormalizedCurrencyData {
  base: string;
  target: string;
  amount: number;
  rate: number;
  convertedAmount: number;
  formattedAmount: string;
  rateDate: string;
}

interface FrankfurterApiResponse {
  base?: unknown;
  quote?: unknown;
  date?: unknown;
  rate?: unknown;
}

export function normalizeFrankfurterRate(
  raw: FrankfurterApiResponse | null | undefined,
  expectedBase: string,
  expectedQuote: string
): { base: string; target: string; rate: number; rateDate: string } {
  const base = typeof raw?.base === "string" ? raw.base.toUpperCase() : "";
  const target = typeof raw?.quote === "string" ? raw.quote.toUpperCase() : "";
  const rate = raw?.rate;
  const rateDate = raw?.date;

  if (
    base !== expectedBase ||
    target !== expectedQuote ||
    typeof rate !== "number" ||
    !Number.isFinite(rate) ||
    rate <= 0 ||
    typeof rateDate !== "string" ||
    !isValidIsoDate(rateDate)
  ) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "frankfurter",
      `Invalid Frankfurter response for ${expectedBase}->${expectedQuote}`
    );
  }

  return { base, target, rate, rateDate };
}

export async function getFrankfurterExchangeRate(
  input: CurrencyQueryInput,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<NormalizedCurrencyData>> {
  const from = String(input.from ?? "").trim().toUpperCase();
  const to = String(input.to ?? "").trim().toUpperCase();
  if (!ISO_CURRENCY_RE.test(from) || !ISO_CURRENCY_RE.test(to)) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "frankfurter",
      "Currency codes must be 3-letter ISO codes (e.g. USD, INR, EUR)"
    );
  }

  const amount = input.amount ?? 1;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "frankfurter",
      "Amount must be a non-negative finite number"
    );
  }

  let datePath = "latest";
  if (input.date !== undefined && input.date !== "") {
    if (typeof input.date !== "string" || !isValidIsoDate(input.date)) {
      throw new RealtimeProviderError("INVALID_INPUT", "frankfurter", "Date must be YYYY-MM-DD");
    }
    datePath = input.date;
  }

  const operation = datePath === "latest" ? "latest" : "historical";
  const cacheKey = buildRealtimeCacheKey("frankfurter", operation, "public", {
    apiVersion: 2,
    from,
    to,
    datePath,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache<{
    base: string;
    target: string;
    rate: number;
    rateDate: string;
  }>(cacheKey, FX_CACHE_TTL_SECONDS, async (signal) => {
    const url = new URL(
      `https://${FRANKFURTER_HOST}/v2/rate/${from.toLowerCase()}/${to.toLowerCase()}`
    );
    if (datePath !== "latest") url.searchParams.set("date", datePath);
    let raw: FrankfurterApiResponse;
    try {
      raw = await executeGuardedProviderGetJson<FrankfurterApiResponse>({
        policy: PROVIDER_POLICIES.frankfurter,
        operation,
        url: url.toString(),
        allowedHostnames: [FRANKFURTER_HOST],
        ctx: { ...ctx, signal },
      });
    } catch (error) {
      if (error instanceof RealtimeProviderError && error.httpStatus === 404) {
        throw new RealtimeProviderError(
          "INVALID_INPUT",
          "frankfurter",
          "Frankfurter does not support the requested currency pair or date",
          { httpStatus: 404, transient: false }
        );
      }
      throw error;
    }

    return normalizeFrankfurterRate(raw, from, to);
  }, { signal: ctx.signal, providerId: "frankfurter" });

  if (
    !value ||
    value.base !== from ||
    value.target !== to ||
    typeof value.rate !== "number" ||
    !Number.isFinite(value.rate) ||
    value.rate <= 0 ||
    typeof value.rateDate !== "string" ||
    !isValidIsoDate(value.rateDate)
  ) {
    throw new RealtimeProviderError(
      "INVALID_RESPONSE",
      "frankfurter",
      "Invalid cached exchange-rate data"
    );
  }

  const convertedAmount = Number(multiplyDecimalStrings(amount, value.rate));
  if (!Number.isFinite(convertedAmount)) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "frankfurter",
      "Converted amount exceeds the supported numeric range"
    );
  }
  let formattedAmount = `${convertedAmount.toFixed(2)} ${value.target}`;
  try {
    formattedAmount = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: value.target,
    }).format(convertedAmount);
  } catch {
    // Fallback if currency code is not supported by Intl
  }

  return {
    provider: "frankfurter",
    operation,
    data: {
      base: value.base,
      target: value.target,
      amount,
      rate: value.rate,
      convertedAmount,
      formattedAmount,
      rateDate: value.rateDate,
    },
    source: {
      name: "Frankfurter (blended reference rates)",
      url: "https://frankfurter.dev/",
      license: "Commercial use permitted by Frankfurter; upstream source terms may apply",
    },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "reference",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings: [
      "Frankfurter provides reference rates, not live intraday FX trading prices.",
    ],
  };
}
