import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { validateProfileUpdate } from "@/features/dashboard/utils/profile-validation";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";

export async function GET() {
  await auth.protect();
  const user = await requireUser();

  return Response.json({
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    imageUrl: user.imageUrl,
    bio: user.bio,
    defaultModel: user.defaultModel,
    themePreference: user.themePreference || "system",
    createdAt: user.createdAt.toISOString(),
  });
}

export async function PATCH(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const rate = await checkRateLimit(`profile:write:${user.id}`, 20, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Profile service temporarily unavailable." },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many profile updates." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await readBoundedJson(req, 16 * 1024);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Request body too large" }, { status: 413 });
    }
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // 5.8: true PATCH semantics — validate the object and update ONLY fields
  // that are explicitly present; never clear omitted fields.
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }
  const bodyObj = body as Record<string, unknown>;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(bodyObj, key);

  const parsed = validateProfileUpdate(bodyObj);
  if (!parsed.valid || !parsed.data) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (has("firstName")) data.firstName = parsed.data.firstName;
  if (has("lastName")) data.lastName = parsed.data.lastName;
  if (has("bio")) data.bio = parsed.data.bio;
  if (has("defaultModel")) data.defaultModel = parsed.data.defaultModel;
  if (has("themePreference")) data.themePreference = parsed.data.themePreference;

  if (Object.keys(data).length === 0) {
    return Response.json({ error: "No valid fields to update" }, { status: 400 });
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data,
    select: {
      firstName: true,
      lastName: true,
      email: true,
      imageUrl: true,
      bio: true,
      defaultModel: true,
      themePreference: true,
      createdAt: true,
    },
  });

  return Response.json({
    ...updated,
    createdAt: updated.createdAt.toISOString(),
  });
}
