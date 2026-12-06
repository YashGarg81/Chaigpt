import { afterAll, beforeEach, describe, expect, it, mock } from "bun:test";
import crypto from "node:crypto";
import { storage } from "../lib/storage";

type Generation = {
  id: string;
  userId: string;
  deletedAt: Date | null;
  outputs: Array<{
    id: string;
    ownerId: string;
    deletedAt: Date | null;
    status: string;
    storageKey: string;
  }>;
};

let signedInUserId = "user-b";
let generation: Generation;
let lastHistoryWhere: Record<string, unknown> | null = null;
let mutationCount = 0;
const testStorageKey = `image-generations/user-a/${crypto.randomUUID()}/output.png`;

const prismaMock = {
  imageGeneration: {
    findMany: async ({ where }: { where: Record<string, unknown> }) => {
      lastHistoryWhere = where;
      return where.userId === generation.userId && generation.deletedAt === null
        ? [generation]
        : [];
    },
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      where.id === generation.id &&
      where.userId === generation.userId &&
      generation.deletedAt === null
        ? generation
        : null,
    update: async () => {
      mutationCount += 1;
    },
    updateMany: async () => {
      mutationCount += 1;
    },
  },
  imageGenerationOutput: {
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      const owner = where.ownerId;
      const parent = where.generation as { id?: string; userId?: string } | undefined;
      return generation.outputs.find((output) =>
        output.id === where.id &&
        output.ownerId === owner &&
        output.deletedAt === null &&
        output.status === where.status &&
        parent?.id === generation.id &&
        parent.userId === generation.userId &&
        generation.userId === signedInUserId
      ) ?? null;
    },
    updateMany: async () => {
      mutationCount += 1;
    },
  },
  $transaction: async (operations: Promise<unknown>[]) => Promise.all(operations),
};

mock.module("@/lib/db", () => ({ prisma: prismaMock }));
mock.module("@/features/auth/action/require-user", () => ({
  requireUser: async () => ({ id: signedInUserId }),
}));
mock.module("@clerk/nextjs/server", () => ({
  auth: { protect: async () => undefined },
}));
mock.module("@/lib/rate-limit", () => ({
  checkRateLimit: async () => ({
    allowed: true,
    remaining: 10,
    retryAfterSeconds: 0,
  }),
}));

const historyRoute = await import("../app/api/images/generations/route");
const generationRoute = await import("../app/api/images/generations/[id]/route");
const outputRoute = await import("../app/api/images/generations/[id]/outputs/[outputId]/route");

describe("AI Image Studio API ownership", () => {
  beforeEach(async () => {
    signedInUserId = "user-b";
    generation = {
      id: "generation-user-a",
      userId: "user-a",
      deletedAt: null,
      outputs: [{
        id: "output-user-a",
        ownerId: "user-a",
        deletedAt: null,
        status: "READY",
        storageKey: testStorageKey,
      }],
    };
    lastHistoryWhere = null;
    mutationCount = 0;
    await storage.putObject(testStorageKey, Buffer.from("private image bytes"));
  });

  afterAll(async () => {
    await storage.deleteObject(testStorageKey);
  });

  it("ignores caller-supplied owner IDs when listing history", async () => {
    const response = await historyRoute.GET();
    const body = await response.json() as { generations: Generation[] };

    expect(response.status).toBe(200);
    expect(body.generations).toEqual([]);
    expect(lastHistoryWhere?.userId).toBe("user-b");
  });

  it("denies another user's generation metadata and deletion", async () => {
    const context = { params: Promise.resolve({ id: "generation-user-a" }) };
    const detail = await generationRoute.GET(new Request("http://local"), context);
    const deletion = await generationRoute.DELETE(new Request("http://local"), context);

    expect(detail.status).toBe(404);
    expect(deletion.status).toBe(404);
    expect(mutationCount).toBe(0);
  });

  it("denies another user's output without reading its private storage object", async () => {
    const response = await outputRoute.GET(new Request("http://local"), {
      params: Promise.resolve({
        id: "generation-user-a",
        outputId: "output-user-a",
      }),
    });

    expect(response.status).toBe(404);
  });

  it("allows the owner to soft-delete a generation and removes its private output", async () => {
    signedInUserId = "user-a";
    const response = await generationRoute.DELETE(new Request("http://local"), {
      params: Promise.resolve({ id: "generation-user-a" }),
    });

    expect(response.status).toBe(200);
    expect(mutationCount).toBe(2);
    await expect(storage.getObject(testStorageKey)).rejects.toThrow();
  });
});
