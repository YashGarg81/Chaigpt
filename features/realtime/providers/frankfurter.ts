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
  amount?: number;
  base?: string;
  date?: string;
  rates?: Record<string, number>;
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
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    throw new RealtimeProviderError("INVALID_INPUT", "frankfurter", "Amount must be a positive number");
  }

  let datePath = "latest";
  if (input.date !== undefined && input.date !== "") {
    if (!ISO_DATE_RE.test(input.date) || Number.isNaN(Date.parse(input.date))) {
      throw new RealtimeProviderError("INVALID_INPUT", "frankfurter", "Date must be YYYY-MM-DD");
    }
    datePath = input.date;
  }

  const operation = datePath === "latest" ? "latest" : "historical";
  const cacheKey = buildRealtimeCacheKey("frankfurter", operation, "public", {
    from,
    to,
    datePath,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache<{
    base: string;
    target: string;
    rate: number;
    rateDate: string;
  }>(cacheKey, FX_CACHE_TTL_SECONDS, async () => {
    const params = new URLSearchParams({ from, to });
    const url = `https://${FRANKFURTER_HOST}/v1/${datePath}?${params.toString()}`;
    const raw = await executeGuardedProviderGetJson<FrankfurterApiResponse>({
      policy: PROVIDER_POLICIES.frankfurter,
      operation,
      url,
      allowedHostnames: [FRANKFURTER_HOST],
      ctx,
    });

    const rate = raw?.rates?.[to];
    if (typeof rate !== "number" || !Number.isFinite(rate) || !raw.date) {
      throw new RealtimeProviderError(
        "INVALID_RESPONSE",
        "frankfurter",
        `Missing exchange rate for ${from}->${to}`
      );
    }

    return {
      base: raw.base ?? from,
      target: to,
      rate,
      rateDate: raw.date,
    };
  });

  const convertedAmount = Number((amount * value.rate).toFixed(6));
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
      name: "Frankfurter (ECB Reference Rates)",
      url: "https://frankfurter.dev/",
      license: "MIT (software); central bank reference-rate terms apply",
    },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "reference",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings: [
      "Frankfurter provides daily central-bank reference rates, not live intraday FX trading prices.",
    ],
  };
}
