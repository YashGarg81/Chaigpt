import { afterAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { buildDocx, buildPdf } from "./fixtures/file-builders";

/**
 * Workstream 4: attachment API contract tests.
 *
 * Prisma, Clerk, storage and the rate limiter are mocked so the route handlers
 * themselves (ownership filters, limits, dedupe, status codes, headers) run
 * for real against an in-memory store.
 */

type AttachmentRow = {
  id: string;
  ownerId: string;
  conversationId: string;
  messageId: string | null;
  originalName: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  fileExtension: string;
  checksum: string | null;
  processingStatus: string;
  extractedText: string | null;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
};

let attachments: AttachmentRow[] = [];
let conversations: Array<{ id: string; userId: string; deletedAt: Date | null }> = [];
let authUserId: string | null = "clerk_user_1";
let rateLimitResult: {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  unavailable?: boolean;
} = { allowed: true, remaining: 99, retryAfterSeconds: 60 };
let rateLimitKeys: string[] = [];
let seq = 0;

const objects = new Map<string, Buffer>();

function matches(row: AttachmentRow, where: Record<string, unknown>): boolean {
  if (where.id !== undefined) {
    if (typeof where.id === "string" && row.id !== where.id) return false;
  }
  if (where.ownerId !== undefined && row.ownerId !== where.ownerId) return false;
  if (
    where.conversationId !== undefined &&
    row.conversationId !== where.conversationId
  ) {
    return false;
  }
  if (where.checksum !== undefined && row.checksum !== where.checksum) return false;
  if (where.mimeType !== undefined && row.mimeType !== where.mimeType) return false;
  if (where.deletedAt === null && row.deletedAt !== null) return false;
  if (where.deletedAt && typeof where.deletedAt === "object") return false;
  const statusFilter = where.processingStatus as
    | { notIn?: string[] }
    | string
    | undefined;
  if (typeof statusFilter === "string" && row.processingStatus !== statusFilter) {
    return false;
  }
  if (
    statusFilter &&
    typeof statusFilter === "object" &&
    statusFilter.notIn?.includes(row.processingStatus)
  ) {
    return false;
  }
  return true;
}

const prismaMock = {
  user: {
    findUnique: async () => ({
      id: "db_user_1",
      clerkId: "clerk_user_1",
      email: "test@example.com",
    }),
  },
  conversation: {
    findFirst: async ({
      where,
    }: {
      where: { id: string; userId: string };
    }) =>
      conversations.find(
        (c) => c.id === where.id && c.userId === where.userId && !c.deletedAt
      ) ?? null,
  },
  attachment: {
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      attachments.find((row) => matches(row, where)) ?? null,
    findMany: async ({
      where,
      select,
    }: {
      where: Record<string, unknown>;
      select?: Record<string, unknown>;
    }) => {
      const rows = attachments.filter((row) => matches(row, where));
      if (!select) return rows;
      return rows.map((row) => {
        const projected: Record<string, unknown> = {};
        for (const key of Object.keys(select)) {
          projected[key] = (row as unknown as Record<string, unknown>)[key];
        }
        return projected;
      });
    },
    aggregate: async ({ where }: { where: Record<string, unknown> }) => {
      const rows = attachments.filter((row) => matches(row, where));
      return {
        _count: { _all: rows.length },
        _sum: { sizeBytes: rows.reduce((sum, row) => sum + row.sizeBytes, 0) },
      };
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      seq += 1;
      const row: AttachmentRow = {
        id: `att_${seq}`,
        ownerId: String(data.ownerId),
        conversationId: String(data.conversationId),
        messageId: null,
        originalName: String(data.originalName),
        storageKey: String(data.storageKey),
        mimeType: String(data.mimeType),
        sizeBytes: Number(data.sizeBytes),
        fileExtension: String(data.fileExtension),
        checksum: (data.checksum as string) ?? null,
        processingStatus: String(data.processingStatus),
        extractedText: (data.extractedText as string) ?? null,
        metadata: data.metadata ?? null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      attachments.push(row);
      return row;
    },
    update: async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => {
      const row = attachments.find((a) => a.id === where.id);
      if (!row) throw new Error("not found");
      Object.assign(row, data);
      return row;
    },
    deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
      const before = attachments.length;
      attachments = attachments.filter((row) => !matches(row, where));
      return { count: before - attachments.length };
    },
  },
};

mock.module("@/lib/db", () => ({ prisma: prismaMock }));

mock.module("@clerk/nextjs/server", () => ({
  auth: {
    protect: async () => {
      if (!authUserId) throw new Error("Unauthorized");
      return { userId: authUserId };
    },
  },
  currentUser: async () => null,
}));

// The real storage module is kept (so `createStorageKey` behaviour is covered)
// and only its object-store methods are swapped for an in-memory map. The
// originals are restored in `afterAll` so other test files see real behaviour.
import { storage as storageProvider } from "../lib/storage";

const realStorageMethods = {
  putObject: storageProvider.putObject.bind(storageProvider),
  getObject: storageProvider.getObject.bind(storageProvider),
  deleteObject: storageProvider.deleteObject.bind(storageProvider),
};

storageProvider.putObject = async (key: string, data: Buffer) => {
  objects.set(key, data);
};
storageProvider.getObject = async (key: string) => {
  const found = objects.get(key);
  if (!found) throw new Error("ENOENT");
  return found;
};
storageProvider.deleteObject = async (key: string) => {
  objects.delete(key);
};

mock.module("@/lib/rate-limit", () => ({
  checkRateLimit: async (key: string) => {
    rateLimitKeys.push(key);
    return rateLimitResult;
  },
}));

mock.module("@/features/auth/action/onboard", () => ({
  onBoard: async () => ({
    id: "db_user_1",
    clerkId: "clerk_user_1",
    email: "test@example.com",
  }),
}));

const uploadRoute = await import("../app/api/attachments/upload/route");
const attachmentRoute = await import("../app/api/attachments/[id]/route");
const listRoute = await import("../app/api/attachments/route");

function uploadRequest(
  file: File,
  conversationId = "conv_1"
): Request {
  const form = new FormData();
  form.append("conversationId", conversationId);
  form.append("file", file);
  return new Request("http://localhost/api/attachments/upload", {
    method: "POST",
    body: form,
  });
}

const routeContext = (id: string) => ({ params: Promise.resolve({ id }) });

/** Buffer isn't a BlobPart in the DOM lib types; copy into a fresh ArrayBuffer. */
function fileOf(bytes: Buffer, name: string, type?: string): File {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new File([copy], name, type ? { type } : undefined);
}

beforeEach(() => {
  attachments = [];
  objects.clear();
  conversations = [
    { id: "conv_1", userId: "db_user_1", deletedAt: null },
    { id: "conv_other", userId: "db_user_other", deletedAt: null },
  ];
  authUserId = "clerk_user_1";
  prismaMock.user.findUnique = async () => ({
    id: "db_user_1",
    clerkId: "clerk_user_1",
    email: "test@example.com",
  });
  rateLimitResult = { allowed: true, remaining: 99, retryAfterSeconds: 60 };
  rateLimitKeys = [];
  seq = 0;
});

describe("Workstream 4: upload route", () => {
  it("stores a validated PDF for the signed-in owner and extracts its text", async () => {
    const res = await uploadRoute.POST(
      uploadRequest(
        fileOf(
          buildPdf("ChaiGPT PDF body with enough text to extract"),
          "report.pdf"
        )
      )
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; processingStatus: string };
    expect(body.processingStatus).toBe("READY");
    expect(attachments.length).toBe(1);
    expect(attachments[0].ownerId).toBe("db_user_1");
    expect(attachments[0].conversationId).toBe("conv_1");
    expect(attachments[0].extractedText).toContain("ChaiGPT PDF body");
    expect(attachments[0].extractedText?.trim().length).toBeGreaterThan(20);
    // Storage key is server-generated, not derived from the filename.
    expect(attachments[0].storageKey).not.toContain("report.pdf");
  });

  it("rejects a conversation owned by another user", async () => {
    const res = await uploadRoute.POST(
      uploadRequest(
        fileOf(Buffer.from("hello"), "note.txt"),
        "conv_other"
      )
    );
    expect(res.status).toBe(404);
    expect(attachments.length).toBe(0);
  });

  it("requires authentication", async () => {
    authUserId = null;
    await expect(
      uploadRoute.POST(
        uploadRequest(fileOf(Buffer.from("hello"), "note.txt"))
      )
    ).rejects.toThrow();
    expect(attachments.length).toBe(0);
  });

  it("rejects spoofed and unsupported files without storing them", async () => {
    const spoofed = await uploadRoute.POST(
      uploadRequest(
        fileOf(buildPdf("pdf"), "fake.csv", "text/csv")
      )
    );
    expect(spoofed.status).toBe(400);
    expect(attachments.length).toBe(0);

    const xlsx = await uploadRoute.POST(
      uploadRequest(
        new File([Buffer.from([0x50, 0x4b, 0x03, 0x04])], "book.xlsx")
      )
    );
    expect(xlsx.status).toBe(400);
    expect(attachments.length).toBe(0);
  });

  it("deduplicates a retried upload instead of creating a second row", async () => {
    const bytes = Buffer.from("name,score\nAlice,10");
    const first = await uploadRoute.POST(
      uploadRequest(fileOf(bytes, "sales.csv"))
    );
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as { id: string };

    const retry = await uploadRoute.POST(
      uploadRequest(fileOf(bytes, "sales.csv"))
    );
    expect(retry.status).toBe(200);
    const retryBody = (await retry.json()) as {
      id: string;
      deduplicated: boolean;
    };
    expect(retryBody.id).toBe(firstBody.id);
    expect(retryBody.deduplicated).toBe(true);
    expect(attachments.length).toBe(1);
  });

  it("retries a previously failed extraction instead of deduplicating it", async () => {
    attachments.push({
      id: "att_failed",
      ownerId: "db_user_1",
      conversationId: "conv_1",
      messageId: null,
      originalName: "rows.csv",
      storageKey: "db_user_1/conv_1/old.csv",
      mimeType: "text/csv",
      sizeBytes: 19,
      fileExtension: "csv",
      checksum: null,
      processingStatus: "FAILED",
      extractedText: null,
      metadata: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });

    const res = await uploadRoute.POST(
      uploadRequest(fileOf(Buffer.from("name,score\nAlice,10"), "rows.csv"))
    );
    expect(res.status).toBe(201);
    const created = attachments.filter((a) => a.processingStatus === "READY");
    expect(created.length).toBe(1);
  });

  it("enforces the per-conversation attachment ceiling", async () => {
    for (let i = 0; i < 50; i++) {
      attachments.push({
        id: `att_fill_${i}`,
        ownerId: "db_user_1",
        conversationId: "conv_1",
        messageId: "msg_1",
        originalName: `f${i}.txt`,
        storageKey: `db_user_1/conv_1/f${i}.txt`,
        mimeType: "text/plain",
        sizeBytes: 10,
        fileExtension: "txt",
        checksum: `sum_${i}`,
        processingStatus: "READY",
        extractedText: "x",
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      });
    }

    const res = await uploadRoute.POST(
      uploadRequest(fileOf(Buffer.from("one more"), "extra.txt"))
    );
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("50 attachments");
  });

  it("returns 429 with Retry-After when the upload rate limit is hit", async () => {
    rateLimitResult = { allowed: false, remaining: 0, retryAfterSeconds: 42 };
    const res = await uploadRoute.POST(
      uploadRequest(fileOf(Buffer.from("hello"), "note.txt"))
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(rateLimitKeys[0]).toBe("upload:db_user_1");
  });

  it("fails closed with 503 when the rate-limit service is unavailable", async () => {
    rateLimitResult = {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 5,
      unavailable: true,
    };
    const res = await uploadRoute.POST(
      uploadRequest(fileOf(Buffer.from("hello"), "note.txt"))
    );
    expect(res.status).toBe(503);
  });

  it("rejects a request whose Content-Length exceeds the limit before buffering", async () => {
    const req = new Request("http://localhost/api/attachments/upload", {
      method: "POST",
      headers: { "content-length": String(60 * 1024 * 1024) },
      body: Buffer.from("x"),
    });
    const res = await uploadRoute.POST(req);
    expect(res.status).toBe(413);
  });

  it("stores DOCX and extracts its paragraphs", async () => {
    const res = await uploadRoute.POST(
      uploadRequest(fileOf(buildDocx(["Docx body line"]), "notes.docx"))
    );
    expect(res.status).toBe(201);
    expect(attachments[0].extractedText).toContain("Docx body line");
  });
});

describe("Workstream 4: attachment listing", () => {
  it("lists only the signed-in user's attachments for the conversation", async () => {
    attachments.push(
      {
        id: "att_mine",
        ownerId: "db_user_1",
        conversationId: "conv_1",
        messageId: "m1",
        originalName: "mine.csv",
        storageKey: "k1",
        mimeType: "text/csv",
        sizeBytes: 10,
        fileExtension: "csv",
        checksum: "c1",
        processingStatus: "READY",
        extractedText: "a,b",
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      },
      {
        id: "att_deleted",
        ownerId: "db_user_1",
        conversationId: "conv_1",
        messageId: "m1",
        originalName: "gone.csv",
        storageKey: "k2",
        mimeType: "text/csv",
        sizeBytes: 10,
        fileExtension: "csv",
        checksum: "c2",
        processingStatus: "DELETED",
        extractedText: null,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: new Date(),
      },
      {
        id: "att_theirs",
        ownerId: "db_user_other",
        conversationId: "conv_1",
        messageId: "m2",
        originalName: "theirs.csv",
        storageKey: "k3",
        mimeType: "text/csv",
        sizeBytes: 10,
        fileExtension: "csv",
        checksum: "c3",
        processingStatus: "READY",
        extractedText: "x,y",
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      }
    );

    const res = await listRoute.GET(
      new Request("http://localhost/api/attachments?conversationId=conv_1")
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      attachments: Array<Record<string, unknown>>;
    };
    expect(body.attachments.map((a) => a.id)).toEqual(["att_mine"]);
    // Storage keys and extracted text are not exposed by the listing.
    expect(body.attachments[0].storageKey).toBeUndefined();
    expect(body.attachments[0].extractedText).toBeUndefined();
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("returns 404 for a conversation the user does not own", async () => {
    const res = await listRoute.GET(
      new Request("http://localhost/api/attachments?conversationId=conv_other")
    );
    expect(res.status).toBe(404);
  });

  it("requires a conversationId and rate limits listing", async () => {
    const missing = await listRoute.GET(
      new Request("http://localhost/api/attachments")
    );
    expect(missing.status).toBe(400);

    rateLimitResult = { allowed: false, remaining: 0, retryAfterSeconds: 9 };
    const limited = await listRoute.GET(
      new Request("http://localhost/api/attachments?conversationId=conv_1")
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("9");
  });
});

describe("Workstream 4: attachment retrieval and deletion", () => {
  function seed() {
    objects.set("db_user_1/conv_1/a.csv", Buffer.from("name,score\nA,1"));
    attachments.push({
      id: "att_1",
      ownerId: "db_user_1",
      conversationId: "conv_1",
      messageId: "m1",
      originalName: "a.csv",
      storageKey: "db_user_1/conv_1/a.csv",
      mimeType: "text/csv",
      sizeBytes: 15,
      fileExtension: "csv",
      checksum: "c1",
      processingStatus: "READY",
      extractedText: "name,score\nA,1",
      metadata: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });
  }

  it("downloads with hardened headers and no-store caching", async () => {
    seed();
    const res = await attachmentRoute.GET(
      new Request("http://localhost/api/attachments/att_1"),
      routeContext("att_1")
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("Content-Disposition")).toContain("attachment");
    expect(await res.text()).toContain("name,score");
  });

  it("returns preview metadata with bounded extracted text", async () => {
    seed();
    const res = await attachmentRoute.GET(
      new Request("http://localhost/api/attachments/att_1?preview=1"),
      routeContext("att_1")
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      text: string;
      isImage: boolean;
      downloadUrl: string;
      storageKey?: string;
    };
    expect(body.text).toContain("name,score");
    expect(body.isImage).toBe(false);
    expect(body.downloadUrl).toBe("/api/attachments/att_1");
    expect(body.storageKey).toBeUndefined();
  });

  it("denies cross-account access to retrieval, preview and deletion", async () => {
    seed();
    authUserId = "clerk_user_2";
    prismaMock.user.findUnique = async () => ({
      id: "db_user_other",
      clerkId: "clerk_user_2",
      email: "other@example.com",
    });

    const get = await attachmentRoute.GET(
      new Request("http://localhost/api/attachments/att_1"),
      routeContext("att_1")
    );
    expect(get.status).toBe(404);

    const preview = await attachmentRoute.GET(
      new Request("http://localhost/api/attachments/att_1?preview=1"),
      routeContext("att_1")
    );
    expect(preview.status).toBe(404);

    const del = await attachmentRoute.DELETE(
      new Request("http://localhost/api/attachments/att_1", { method: "DELETE" }),
      routeContext("att_1")
    );
    expect(del.status).toBe(404);
    expect(attachments[0].deletedAt).toBeNull();
  });

  it("soft-deletes, hides the row afterwards and removes the stored object", async () => {
    seed();
    const del = await attachmentRoute.DELETE(
      new Request("http://localhost/api/attachments/att_1", { method: "DELETE" }),
      routeContext("att_1")
    );
    expect(del.status).toBe(200);
    expect(attachments[0].deletedAt).not.toBeNull();
    expect(attachments[0].processingStatus).toBe("DELETED");
    expect(objects.has("db_user_1/conv_1/a.csv")).toBe(false);

    const after = await attachmentRoute.GET(
      new Request("http://localhost/api/attachments/att_1"),
      routeContext("att_1")
    );
    expect(after.status).toBe(404);
  });

  it("rate limits retrieval and deletion separately", async () => {
    seed();
    rateLimitResult = { allowed: false, remaining: 0, retryAfterSeconds: 3 };
    const get = await attachmentRoute.GET(
      new Request("http://localhost/api/attachments/att_1"),
      routeContext("att_1")
    );
    expect(get.status).toBe(429);
    expect(rateLimitKeys[0]).toBe("attachments:read:db_user_1");

    rateLimitKeys = [];
    const del = await attachmentRoute.DELETE(
      new Request("http://localhost/api/attachments/att_1", { method: "DELETE" }),
      routeContext("att_1")
    );
    expect(del.status).toBe(429);
    expect(rateLimitKeys[0]).toBe("attachments:delete:db_user_1");
  });

  it("reports a missing object without leaking the storage key", async () => {
    attachments.push({
      id: "att_missing",
      ownerId: "db_user_1",
      conversationId: "conv_1",
      messageId: null,
      originalName: "gone.pdf",
      storageKey: "db_user_1/conv_1/gone.pdf",
      mimeType: "application/pdf",
      sizeBytes: 10,
      fileExtension: "pdf",
      checksum: null,
      processingStatus: "READY",
      extractedText: null,
      metadata: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });
    const res = await attachmentRoute.GET(
      new Request("http://localhost/api/attachments/att_missing"),
      routeContext("att_missing")
    );
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("File unavailable");
  });
});

afterAll(() => {
  storageProvider.putObject = realStorageMethods.putObject;
  storageProvider.getObject = realStorageMethods.getObject;
  storageProvider.deleteObject = realStorageMethods.deleteObject;
});
