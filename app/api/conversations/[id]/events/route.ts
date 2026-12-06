import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { getConversationRole } from "@/features/collaboration/membership";
import { checkRateLimit } from "@/lib/rate-limit";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  await auth.protect();
  const user = await requireUser();
  const { id: conversationId } = await context.params;

  const role = await getConversationRole(conversationId, user.id);
  if (!role) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const rate = await checkRateLimit("collab:events:" + user.id, 40, 60_000);
  if (!rate.allowed) return Response.json({ error: "Event connection limit reached" }, { status: rate.unavailable ? 503 : 429 });
  const url = new URL(req.url);
  const rawCursor =
    req.headers.get("last-event-id") ?? url.searchParams.get("cursor") ?? "0";
  let lastSequence = Number.parseInt(rawCursor, 10);
  if (!Number.isFinite(lastSequence) || lastSequence < 0) {
    lastSequence = 0;
  }

  const encoder = new TextEncoder();


  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      let running = false;
      const deadline = Date.now() + 55_000;
      const closeStream = () => {
        if (closed) return;
        closed = true;
        clearInterval(pollTimer);
        clearInterval(heartbeatTimer);
        req.signal.removeEventListener("abort", closeStream);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      const sendEvents = async () => {
        if (closed || req.signal.aborted || Date.now() >= deadline) {
          closeStream();
          return;
        }
        if (running) return;
        running = true;
        try {
        const currentRole = await getConversationRole(conversationId, user.id);
        if (closed) return;
        if (!currentRole) {
          controller.enqueue(
            encoder.encode(`event: access_revoked\ndata: {}\n\n`)
          );
          closeStream();
          return;
        }

        const events = await prisma.conversationEvent
          .findMany({
            where: {
              conversationId,
              sequence: { gt: lastSequence },
            },
            orderBy: { sequence: "asc" },
            take: 100,
          });
        if (closed) return;

        for (const ev of events) {
          if (ev.sequence <= lastSequence) continue;
          lastSequence = Math.max(lastSequence, ev.sequence);
          const payload = JSON.stringify({
            id: ev.id,
            conversationId: ev.conversationId,
            generationId: ev.generationId,
            type: ev.type,
            sequence: ev.sequence,
            payload: ev.payload,
            createdAt: ev.createdAt.toISOString(),
          });
          controller.enqueue(
            encoder.encode(`id: ${ev.sequence}\nevent: ${ev.type}\ndata: ${payload}\n\n`)
          );
        }
        } catch {
          closeStream();
        } finally {
          running = false;
        }
      };

      req.signal.addEventListener("abort", closeStream, { once: true });
      const pollTimer = setInterval(() => {
        void sendEvents();
      }, 1500);

      const heartbeatTimer = setInterval(() => {
        if (closed || req.signal.aborted) {
          closeStream();
          return;
        }
        try {
          controller.enqueue(encoder.encode(`: heartbeat\n\n`));
        } catch {
          closeStream();
        }
      }, 15000);

      await sendEvents();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
