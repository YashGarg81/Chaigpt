import crypto from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { requireUser } from "@/features/auth/action/require-user";
import {
  olaGeocode,
  olaDirections,
  olaPlaceDetails,
  olaPlacesAutocomplete,
  olaPlacesNearbySearch,
} from "@/features/realtime/providers/ola-maps";
import { RealtimeProviderError } from "@/features/realtime/types";
import {
  InvalidMapsRequestBodyEncodingError,
  MapsRequestBodyTooLargeError,
  readMapsRequestBody,
  validateMapsActionInput,
} from "@/features/maps/utils/validation";
import { checkRateLimit } from "@/lib/rate-limit";

const MAX_REQUEST_BYTES = 16 * 1024;

function providerErrorResponse(error: RealtimeProviderError): NextResponse {
  const responses: Record<
    RealtimeProviderError["code"],
    { status: number; message: string }
  > = {
    INVALID_INPUT: { status: 400, message: error.message },
    RATE_LIMITED: {
      status: 429,
      message: "Maps requests are temporarily rate-limited.",
    },
    TIMEOUT: { status: 504, message: "The maps provider timed out." },
    PROVIDER_UNAVAILABLE: {
      status: 502,
      message: "The maps provider is temporarily unavailable.",
    },
    INVALID_RESPONSE: {
      status: 502,
      message: "The maps provider returned invalid data.",
    },
    AUTH_CONFIG_ERROR: {
      status: 503,
      message: "The maps provider is not configured.",
    },
    LICENSING_BLOCKED: {
      status: 503,
      message: "The maps provider is unavailable under the current license.",
    },
  };
  const response = responses[error.code];
  return NextResponse.json(
    { error: response.message, code: error.code },
    { status: response.status }
  );
}

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session.userId) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const user = await requireUser();

    // M9: per-user rate limit before any provider spend.
    const rate = await checkRateLimit(`maps:${user.id}`, 60, 60_000);
    if (rate.unavailable) {
      return NextResponse.json(
        { error: "Maps service temporarily unavailable." },
        { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
      );
    }
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many maps requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
      );
    }

    if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return NextResponse.json(
        { error: "Content-Type must be application/json" },
        { status: 415 }
      );
    }

    const contentLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
      return NextResponse.json(
        { error: "Maps request body exceeds 16 KB" },
        { status: 413 }
      );
    }

    let rawBody: string;
    try {
      rawBody = await readMapsRequestBody(req, MAX_REQUEST_BYTES);
    } catch (error) {
      if (error instanceof MapsRequestBodyTooLargeError) {
        return NextResponse.json(
          { error: "Maps request body exceeds 16 KB" },
          { status: 413 }
        );
      }
      if (error instanceof InvalidMapsRequestBodyEncodingError) {
        return NextResponse.json(
          { error: "Maps request body must be valid UTF-8" },
          { status: 400 }
        );
      }
      throw error;
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const input = validateMapsActionInput(parsedBody);
    const ctx = {
      userId: user.id,
      requestId: crypto.randomUUID(),
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(12_000)]),
    };

    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new RealtimeProviderError("TIMEOUT", "ola_maps", "The maps provider timed out."));
      }, 12_000);
    });

    const executeAction = async (): Promise<NextResponse> => {
      switch (input.action) {
        case "autocomplete":
          return NextResponse.json(
            await olaPlacesAutocomplete({ query: input.query }, ctx)
          );
        case "details":
          return NextResponse.json(await olaPlaceDetails(input.placeId, ctx));
        case "geocode":
          return NextResponse.json(await olaGeocode(input.query, ctx));
        case "nearby":
          return NextResponse.json(
            await olaPlacesNearbySearch(
              { latitude: input.latitude, longitude: input.longitude },
              ctx
            )
          );
        case "directions":
          return NextResponse.json(
            await olaDirections(
              {
                originLat: input.originLat,
                originLng: input.originLng,
                destLat: input.destLat,
                destLng: input.destLng,
                mode: input.mode,
              },
              ctx
            )
          );
      }
    };

    return await Promise.race([executeAction(), timeoutPromise]);
  } catch (error) {
    if (error instanceof RealtimeProviderError) {
      return providerErrorResponse(error);
    }
    console.error("Maps API request failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Maps request failed" }, { status: 500 });
  }
}
