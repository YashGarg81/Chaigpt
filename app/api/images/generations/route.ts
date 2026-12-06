import crypto from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { storage } from "@/lib/storage";
import {
  canActivateProviderForExecution,
  executeWithProviderGuard,
  PROVIDER_POLICIES,
} from "@/features/tools/utils/provider-policy";
import {
  DAILY_IMAGE_GENERATION_LIMIT,
  MAX_VARIATIONS,
  imageGenerationStorageKey,
  parseImageStudioInput,
  validateGeneratedImage,
  validateSourceImageName,
  type ImageGenerationKindInput,
} from "@/features/images/utils/image-studio";

async function fetchPollinationsOutputUrl(url: string, signal: AbortSignal): Promise<Buffer> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Provider returned an invalid image URL");
  }
  if (parsed.protocol !== "https:" ||
    (parsed.hostname !== "media.pollinations.ai" && !parsed.hostname.endsWith(".pollinations.ai"))) {
    throw new Error("Provider returned an untrusted image URL");
  }
  const response = await fetch(parsed.toString(), {
    headers: { Accept: "image/png,image/webp,image/*" },
    signal,
  });
  if (!response.ok) {
    throw Object.assign(new Error(`Provider output fetch failed with HTTP ${response.status}`), {
      status: response.status,
    });
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 30 * 1024 * 1024) {
    throw new Error("Generated image exceeds 30 MB");
  }
  return bytes;
}

async function returnLimit(key: string, limit: number, windowMs: number) {
  const rate = await checkRateLimit(key, limit, windowMs);
  if (rate.unavailable) {
    return Response.json(
      { error: "Image generation rate limit service unavailable" },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many image generation requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  return null;
}

export async function GET() {
  await auth.protect();
  const user = await requireUser();

  const limited = await returnLimit(`images:history:${user.id}`, 60, 60_000);
  if (limited) return limited;

  const generations = await prisma.imageGeneration.findMany({
    where: { userId: user.id, deletedAt: null },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      outputs: {
        where: { ownerId: user.id, deletedAt: null, status: "READY" },
        orderBy: { position: "asc" },
        select: {
          id: true,
          mimeType: true,
          sizeBytes: true,
          width: true,
          height: true,
          position: true,
          status: true,
        },
      },
    },
  });

  return Response.json(
    { generations },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function POST(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const limited = await returnLimit(`images:generate:${user.id}`, 6, 60_000);
  if (limited) return limited;

  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 22 * 1024 * 1024) {
    return Response.json({ error: "Image generation request exceeds the 20 MB source limit" }, { status: 413 });
  }

  let raw: Record<string, unknown>;
  let sourceFile: File | null = null;
  try {
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await req.formData();
      raw = Object.fromEntries(
        [...form.entries()]
          .filter(([key]) => key !== "source")
          .map(([key, value]) => [key, typeof value === "string" ? value : String(value)])
      );
      raw.variationCount = Number(raw.variationCount ?? 1);
      const candidate = form.get("source");
      if (candidate instanceof File) sourceFile = candidate;
    } else {
      const body = await req.json();
      raw = body && typeof body === "object" && !Array.isArray(body)
        ? body as Record<string, unknown>
        : {};
    }
  } catch {
    return Response.json({ error: "Invalid image generation payload" }, { status: 400 });
  }

  const parsed = parseImageStudioInput(raw);
  if ("error" in parsed) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }
  const input = parsed.data;

  if (input.kind !== "TEXT_TO_IMAGE" && !input.sourceAttachmentId && !sourceFile) {
    return Response.json({ error: "A source image is required for this operation" }, { status: 400 });
  }

  const policy = PROVIDER_POLICIES["pollinations-images"];
  if (!policy) {
    return Response.json({ error: "Image provider policy is unavailable" }, { status: 503 });
  }
  const activation = canActivateProviderForExecution(policy);
  if (!activation.allowed) {
    return Response.json(
      { error: "Image generation is disabled until provider pricing and billing limits are verified" },
      { status: 503 }
    );
  }

  const apiKey = process.env.POLLINATIONS_API_KEY?.trim();
  if (!apiKey) {
    return Response.json({ error: "Image generation is not configured on this server" }, { status: 503 });
  }

  const generationId = crypto.randomUUID();
  let sourceStorageKey: string | null = null;
  let sourceAttachmentId: string | null = null;
  let sourceMimeType: "image/png" | "image/jpeg" | "image/webp" | null = null;
  let sourceBuffer: Buffer | null = null;
  let generation: Awaited<ReturnType<typeof prisma.imageGeneration.create>>;

  if (input.sourceAttachmentId) {
    const attachment = await prisma.attachment.findFirst({
      where: {
        id: input.sourceAttachmentId,
        ownerId: user.id,
        deletedAt: null,
      },
    });
    if (!attachment) {
      return Response.json({ error: "Source image not found" }, { status: 404 });
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(attachment.mimeType)) {
      return Response.json({ error: "Source attachment must be PNG, JPEG or WebP" }, { status: 400 });
    }
    try {
      sourceBuffer = await storage.getObject(attachment.storageKey);
      const validated = validateSourceImageName(attachment.originalName, sourceBuffer);
      sourceStorageKey = attachment.storageKey;
      sourceAttachmentId = attachment.id;
      sourceMimeType = validated.mimeType;
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : "Source image is unavailable" },
        { status: 400 }
      );
    }
  } else if (sourceFile) {
    try {
      sourceBuffer = Buffer.from(await sourceFile.arrayBuffer());
      const validated = validateSourceImageName(sourceFile.name, sourceBuffer);
      sourceMimeType = validated.mimeType;
      sourceStorageKey = imageGenerationStorageKey(user.id, generationId, `source.${validated.ext}`);
      await storage.putObject(sourceStorageKey, sourceBuffer);
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : "Invalid source image" },
        { status: 400 }
      );
    }
  }

  if (input.parentId) {
    const parent = await prisma.imageGeneration.findFirst({
      where: { id: input.parentId, userId: user.id, deletedAt: null },
      select: { id: true },
    });
    if (!parent) {
      return Response.json({ error: "Parent generation not found" }, { status: 404 });
    }
  }

  const periodStart = new Date(Date.now() - 24 * 60 * 60 * 1000);
  try {
    generation = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      const reserved = await tx.imageGeneration.aggregate({
        where: { userId: user.id, createdAt: { gte: periodStart } },
        _sum: { variationCount: true },
      });
      const dailyUsage = reserved._sum.variationCount ?? 0;
      if (dailyUsage + input.variationCount > DAILY_IMAGE_GENERATION_LIMIT) {
        throw Object.assign(
          new Error(`Daily image generation limit reached (${DAILY_IMAGE_GENERATION_LIMIT})`),
          { status: 429 }
        );
      }
      return tx.imageGeneration.create({
        data: {
          id: generationId,
          userId: user.id,
          kind: input.kind as ImageGenerationKindInput,
          status: "PROCESSING",
          prompt: input.prompt,
          provider: "pollinations",
          model: input.kind === "TEXT_TO_IMAGE"
            ? (process.env.POLLINATIONS_IMAGE_MODEL?.trim() || "tongyi-mai/z-image-turbo")
            : (process.env.POLLINATIONS_IMAGE_EDIT_MODEL?.trim() || "microsoft/mai-image-2.7-flash"),
          size: input.size,
          quality: input.quality,
          outputFormat: input.outputFormat,
          background: input.background,
          variationCount: input.variationCount,
          settingsJson: {
            kind: input.kind,
            size: input.size,
            quality: input.quality,
            outputFormat: input.outputFormat,
            background: input.background,
            variationCount: input.variationCount,
          },
          sourceAttachmentId,
          sourceStorageKey,
          parentId: input.parentId || null,
          groupId: crypto.randomUUID(),
        },
      });
    });
  } catch (error) {
    if (sourceStorageKey && !sourceAttachmentId) {
      await storage.deleteObject(sourceStorageKey).catch(() => {});
    }
    const status = error && typeof error === "object" && "status" in error
      ? Number((error as { status?: number }).status)
      : 500;
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not reserve image generation budget" },
      { status: status === 429 ? 429 : 500 }
    );
  }

  const storedOutputKeys: string[] = [];
  try {
    let providerRequestId: string | null = null;
    let providerError: unknown = null;

    for (let index = 0; index < Math.min(input.variationCount, MAX_VARIATIONS); index++) {
      try {
        const providerRequest = {
          model: generation.model,
          prompt: input.prompt,
          n: 1,
          seed: crypto.randomInt(1, 2147483647),
          size: input.size,
          quality: input.quality,
          output_format: input.outputFormat,
          background: input.background,
          response_format: "b64_json",
          ...(input.kind !== "TEXT_TO_IMAGE" && sourceBuffer && sourceMimeType
            ? {
                image: [{
                  image_url: `data:${sourceMimeType};base64,${sourceBuffer.toString("base64")}`,
                }],
              }
            : {}),
        };

        const providerResult = await executeWithProviderGuard(
          {
            policy,
            userId: user.id,
            requestId: `${generation.id}:v${index + 1}`,
            operation: "generate",
            costStatus: "UNVERIFIED",
          },
          async (signal) => {
            const endpoint = input.kind === "TEXT_TO_IMAGE"
              ? "https://gen.pollinations.ai/v1/images/generations"
              : "https://gen.pollinations.ai/v1/images/edits";
            const response = await fetch(endpoint, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
                Accept: "application/json",
              },
              body: JSON.stringify(providerRequest),
              signal,
            });
            if (!response.ok) {
              const body = await response.text().catch(() => "");
              let message = `Pollinations image request failed with HTTP ${response.status}`;
              try {
                const parsed = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
                message =
                  (typeof parsed.error === "object" ? parsed.error.message : parsed.error) ||
                  parsed.message ||
                  message;
              } catch {
                if (body.trim()) message = body.trim().slice(0, 500);
              }
              throw Object.assign(new Error(message), { status: response.status });
            }
            return await response.json() as {
              id?: string;
              data?: Array<{ b64_json?: string; url?: string }>;
            };
          }
        );

        providerRequestId = providerRequestId ?? providerResult.id ?? null;
        const item = (providerResult.data ?? []).find((candidate) =>
          Boolean(candidate.b64_json) || Boolean(candidate.url)
        );
        if (!item) throw new Error("Provider returned no image data");

        const bytes = item.b64_json
          ? Buffer.from(item.b64_json, "base64")
          : item.url
            ? await fetchPollinationsOutputUrl(item.url, AbortSignal.timeout(30_000))
            : null;
        if (!bytes) throw new Error("Provider returned no image data");
      const validated = validateGeneratedImage(bytes);
      const actualExt = validated.mimeType === "image/png"
        ? "png"
        : validated.mimeType === "image/jpeg"
          ? "jpg"
          : "webp";
      const storageKey = imageGenerationStorageKey(
        user.id,
        generation.id,
        `output-${index + 1}.${actualExt}`
      );
      await storage.putObject(storageKey, bytes);
      storedOutputKeys.push(storageKey);
      await prisma.imageGenerationOutput.create({
        data: {
          generationId: generation.id,
          ownerId: user.id,
          storageKey,
          mimeType: validated.mimeType,
          sizeBytes: bytes.length,
          checksum: validated.checksum,
          position: index,
          status: "READY",
        },
      });
      } catch (error) {
        providerError = error;
        const status = error && typeof error === "object" && "status" in error
          ? Number((error as { status?: number }).status)
          : 0;
        if (status === 401 || status === 403 || status === 429) break;
      }
    }

    if (providerRequestId) {
      await prisma.imageGeneration.update({
        where: { id: generation.id },
        data: { providerRequestId },
      });
    }

    if (!storedOutputKeys.length) {
      throw providerError instanceof Error
        ? providerError
        : new Error("Provider returned no image data");
    }

    const status = storedOutputKeys.length === input.variationCount ? "SUCCEEDED" : "PARTIAL";
    await prisma.imageGeneration.update({
      where: { id: generation.id },
      data: { status, completedAt: new Date() },
    });

    const completed = await prisma.imageGeneration.findUnique({
      where: { id: generation.id, userId: user.id },
      include: {
        outputs: {
          where: { ownerId: user.id, deletedAt: null, status: "READY" },
          orderBy: { position: "asc" },
        },
      },
    });

    return Response.json({ generation: completed }, { status: 201 });
  } catch (error) {
    await prisma.imageGeneration.update({
      where: { id: generation.id },
      data: {
        status: "FAILED",
        errorCode: error instanceof Error ? error.name : "PROVIDER_ERROR",
        completedAt: new Date(),
      },
    });
    await Promise.all(storedOutputKeys.map((key) => storage.deleteObject(key).catch(() => {})));
    await prisma.imageGenerationOutput.deleteMany({
      where: { generationId: generation.id, storageKey: { in: storedOutputKeys } },
    }).catch(() => {});
    if (sourceStorageKey && !sourceAttachmentId) {
      await storage.deleteObject(sourceStorageKey).catch(() => {});
      await prisma.imageGeneration.update({
        where: { id: generation.id },
        data: { sourceStorageKey: null },
      });
    }
    const status = error && typeof error === "object" && "status" in error
      ? Number((error as { status?: number }).status)
      : 502;
    const safeStatus = status === 429 ? 429 : status >= 400 && status < 600 ? status : 502;
    return Response.json(
      { error: error instanceof Error ? error.message : "Image generation failed" },
      { status: safeStatus }
    );
  }
}
