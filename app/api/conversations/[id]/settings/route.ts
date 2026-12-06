import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { validateChatControlsInput } from "@/features/conversation/utils/chat-controls";
import { prisma } from "@/lib/db";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const conversation = await prisma.conversation.findFirst({
    where: { id, userId: user.id, deletedAt: null },
    select: { id: true, model: true, systemPrompt: true },
  });

  if (!conversation) {
    return Response.json({ error: "Conversation not found" }, { status: 404 });
  }

  return Response.json({
    id: conversation.id,
    model: conversation.model || "openrouter/free",
    systemPrompt: conversation.systemPrompt ?? "",
  });
}

export async function PATCH(req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  let body: unknown;
  try {
    body = await readBoundedJson(req, 16 * 1024);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Request body too large" }, { status: 413 });
    }
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // 5.8: true PATCH semantics — update only explicitly supplied fields.
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }
  const bodyObj = body as Record<string, unknown>;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(bodyObj, key);

  const parsed = validateChatControlsInput(bodyObj);
  if (!parsed.valid) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (has("model")) data.model = parsed.model;
  if (has("systemPrompt")) data.systemPrompt = parsed.systemPrompt;
  if (Object.keys(data).length === 0) {
    return Response.json({ error: "No valid fields to update" }, { status: 400 });
  }

  const updated = await prisma.conversation.updateMany({
    where: { id, userId: user.id, deletedAt: null },
    data,
  });

  if (updated.count === 0) {
    return Response.json({ error: "Conversation not found" }, { status: 404 });
  }

  // Re-read to return accurate current state.
  const current = await prisma.conversation.findFirst({
    where: { id, userId: user.id, deletedAt: null },
    select: { model: true, systemPrompt: true },
  });

  return Response.json({
    id,
    model: current?.model || "openrouter/free",
    systemPrompt: current?.systemPrompt ?? "",
  });
}
