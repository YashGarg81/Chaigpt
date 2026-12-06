import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { validateOlaImageBuffer } from "@/features/maps/utils/read-ola-image";
import { olaStreetViewImage } from "@/features/realtime/providers/ola-maps";
import { safePinnedHttpsBuffer } from "@/features/search/utils/web-search";

// Ola's live Street View metadata returned this image host. A strict allowlist
// is intentional: the provider URL is untrusted input, and the proxy must not
// become a general-purpose fetcher for arbitrary public hosts.
const OLA_STREET_VIEW_IMAGE_HOSTS = ["placeimages.olamaps.io"];

/**
 * Server-side proxy for Ola Maps Street View imagery. The client receives
 * only `/api/maps/streetview/image?imageId=...`; the provider image URL (and
 * any credential it carries) never reaches the browser.
 */
export async function GET(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const imageId = new URL(req.url).searchParams.get("imageId")?.trim();
  if (!imageId || imageId.length > 300) {
    return new Response("imageId is required", { status: 400 });
  }

  try {
    const metadata = await olaStreetViewImage(imageId, {
      userId: user.id,
      requestId: crypto.randomUUID(),
      signal: req.signal,
    });
    const upstream = await safePinnedHttpsBuffer({
      url: metadata.data.imageUrl,
      allowedHostnames: OLA_STREET_VIEW_IMAGE_HOSTS,
      headers: { Accept: "image/*" },
      signal: req.signal,
      maxResponseBytes: 8 * 1024 * 1024,
    });
    const image = validateOlaImageBuffer({
      status: upstream.statusCode,
      contentType: upstream.headers.get("content-type"),
      contentLength: upstream.headers.get("content-length"),
      contentRange: upstream.headers.get("content-range"),
      buf: upstream.body,
    });
    return new Response(new Uint8Array(image.buf), {
      status: 200,
      headers: {
        "Content-Type": image.contentType,
        "Content-Length": String(image.buf.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return new Response("Street View image unavailable", { status: 502 });
  }
}
