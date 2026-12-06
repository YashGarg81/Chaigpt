import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { readOlaImage } from "@/features/maps/utils/read-ola-image";
import { executeWithProviderGuard, PROVIDER_POLICIES } from "@/features/tools/utils/provider-policy";
import { OLA_MAPS_HOST, getOlaMapsApiKey, getOlaMapsHeaders } from "@/features/realtime/providers/ola-maps";

/**
 * H1: server-side proxy for Ola Maps place photos. The client/model only ever
 * receives `/api/maps/photo?...`; `OLA_MAPS_API_KEY` stays server-side. The
 * upstream request goes through `executeWithProviderGuard` (activation,
 * rate-limit, concurrency, circuit-breaker, usage accounting).
 */
export async function GET(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const photoReference = new URL(req.url).searchParams.get("photo_reference")?.trim();
  if (!photoReference || photoReference.length > 500) {
    return new Response("photo_reference is required", { status: 400 });
  }

  try {
    const result = await executeWithProviderGuard(
      {
        policy: PROVIDER_POLICIES["ola-maps"],
        userId: user.id,
        requestId: crypto.randomUUID(),
        operation: "place_photos",
        signal: req.signal,
      },
      async (signal) => {
        const apiKey = getOlaMapsApiKey();
        const upstream = `https://${OLA_MAPS_HOST}/places/v1/photo?photo_reference=${encodeURIComponent(photoReference)}&api_key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(upstream, {
          method: "GET",
          headers: getOlaMapsHeaders(),
          signal,
          redirect: "error",
        });
        return readOlaImage(res);
      }
    );

    return new Response(new Uint8Array(result.buf), {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "Content-Length": String(result.buf.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return new Response("Photo unavailable", { status: 502 });
  }
}
