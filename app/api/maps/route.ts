import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { requireUser } from "@/features/auth/action/require-user";
import {
  olaDirections,
  olaPlaceDetails,
  olaPlacesAutocomplete,
  olaPlacesNearbySearch,
} from "@/features/realtime/providers/ola-maps";

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action ?? "");
    const ctx = { userId: user.id, requestId: crypto.randomUUID() };

    if (action === "autocomplete") {
      const res = await olaPlacesAutocomplete({ query: String(body.query ?? "") }, ctx);
      return NextResponse.json(res);
    }
    if (action === "details") {
      const res = await olaPlaceDetails(String(body.placeId ?? ""), ctx);
      return NextResponse.json(res);
    }
    if (action === "nearby") {
      const res = await olaPlacesNearbySearch(
        { latitude: Number(body.latitude), longitude: Number(body.longitude) },
        ctx
      );
      return NextResponse.json(res);
    }
    if (action === "directions") {
      const res = await olaDirections(
        {
          originLat: Number(body.originLat),
          originLng: Number(body.originLng),
          destLat: Number(body.destLat),
          destLng: Number(body.destLng),
          mode: (body.mode as "driving" | "walking" | "bicycling" | "auto") ?? "driving",
        },
        ctx
      );
      return NextResponse.json(res);
    }
    return NextResponse.json({ error: "Unsupported maps action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Maps request failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
