import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const STORAGE_ROOT = path.resolve(process.cwd(), ".chai-storage");

export interface StorageProvider {
  putObject(key: string, data: Buffer): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
}

function resolveSafePath(key: string): string {
  const normalized = key.replace(/\\/g, "/");
  // L8: reject `..` as a PATH SEGMENT, not substring ("a..b" is fine).
  const segments = normalized.split("/");
  if (
    !normalized ||
    path.isAbsolute(normalized) ||
    segments.some((s) => s === "..")
  ) {
    throw new Error("Invalid storage key");
  }
  const full = path.resolve(STORAGE_ROOT, normalized);
  if (full !== STORAGE_ROOT && !full.startsWith(STORAGE_ROOT + path.sep)) {
    throw new Error("Storage path traversal rejected");
  }
  return full;
}

class LocalPrivateStorage implements StorageProvider {
  async putObject(key: string, data: Buffer): Promise<void> {
    const target = resolveSafePath(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }

  async getObject(key: string): Promise<Buffer> {
    const target = resolveSafePath(key);
    return readFile(target);
  }

  async deleteObject(key: string): Promise<void> {
    const target = resolveSafePath(key);
    try {
      await unlink(target);
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return;
      }
      throw error;
    }
  }
}

class S3CompatibleStorage implements StorageProvider {
  private readonly endpoint: string;
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly region: string;
  private readonly host: string;

  constructor() {
    const endpoint = process.env.S3_ENDPOINT?.trim();
    const bucket = process.env.S3_BUCKET?.trim();
    const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();

    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        "STORAGE_BACKEND=s3 requires S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY"
      );
    }
    // 5.5: require HTTPS for object storage in this mode.
    if (!endpoint.startsWith("https://")) {
      throw new Error("STORAGE_BACKEND=s3 requires an https:// S3_ENDPOINT");
    }
    const endpointUrl = new URL(endpoint);
    if (endpointUrl.username || endpointUrl.password) {
      throw new Error("STORAGE_BACKEND=s3 S3_ENDPOINT must not contain credentials");
    }

    this.endpoint = endpoint.replace(/\/+$/, "");
    this.bucket = bucket;
    this.accessKeyId = accessKeyId;
    this.secretAccessKey = secretAccessKey;
    this.region = process.env.S3_REGION?.trim() || "us-east-1";
    this.host = new URL(this.endpoint).host;
  }

  private objectUrl(key: string): string {
    const normalized = key.replace(/\\/g, "/");
    if (!normalized || path.isAbsolute(normalized) || normalized.split("/").some((s) => s === "..")) {
      throw new Error("Invalid storage key");
    }
    // Encode each segment exactly like the canonical URI used for the
    // signature. Raw keys containing spaces, '#', or '?' would otherwise be
    // sent at a different path than the one that was signed.
    return `${this.endpoint}/${this.bucket}/${normalized.split("/").map(s3UriEncode).join("/")}`;
  }

  /** AWS Signature Version 4. */
  private authHeaders(method: string, key: string, payload?: Buffer): Record<string, string> {
    const normalized = key.replace(/\\/g, "/");
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ""); // YYYYMMDDTHHMMSSZ
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = crypto
      .createHash("sha256")
      .update(payload ? new Uint8Array(payload) : Buffer.alloc(0))
      .digest("hex");

    const canonicalUri = `/${this.bucket}/${normalized.split("/").map(s3UriEncode).join("/")}`;
    const canonicalQuery = "";
    const canonicalHeaders = `host:${this.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join("\n");

    const scope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      scope,
      crypto.createHash("sha256").update(canonicalRequest).digest("hex"),
    ].join("\n");

    const kDate = crypto.createHmac("sha256", `AWS4${this.secretAccessKey}`).update(dateStamp).digest();
    const kRegion = crypto.createHmac("sha256", kDate).update(this.region).digest();
    const kService = crypto.createHmac("sha256", kRegion).update("s3").digest();
    const kSigning = crypto.createHmac("sha256", kService).update("aws4_request").digest();
    const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");

    return {
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      Authorization:
        `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
  }

  async putObject(key: string, data: Buffer): Promise<void> {
    const res = await fetch(this.objectUrl(key), {
      method: "PUT",
      headers: {
        ...this.authHeaders("PUT", key, data),
        "Content-Type": "application/octet-stream",
      },
      body: new Uint8Array(data),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`S3 putObject failed with status ${res.status}`);
    }
  }

  async getObject(key: string): Promise<Buffer> {
    const res = await fetch(this.objectUrl(key), {
      method: "GET",
      headers: this.authHeaders("GET", key),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`S3 getObject failed with status ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async deleteObject(key: string): Promise<void> {
    const res = await fetch(this.objectUrl(key), {
      method: "DELETE",
      headers: this.authHeaders("DELETE", key),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`S3 deleteObject failed with status ${res.status}`);
    }
  }
}

/** RFC3986 URI-encoding for a single S3 path segment. */
function s3UriEncode(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function createStorageProvider(): StorageProvider {
  const backend = process.env.STORAGE_BACKEND?.trim().toLowerCase();

  if (backend === "s3") {
    return new S3CompatibleStorage();
  }

  // Production must use durable object storage: the local filesystem is
  // ephemeral on serverless hosts and would lose uploads between requests.
  // Skip during `next build` module evaluation so CI doesn't need S3 creds.
  if (
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    throw new Error(
      "STORAGE_BACKEND must be 's3' in production (local storage is not durable)."
    );
  }

  return new LocalPrivateStorage();
}

export const storage: StorageProvider = createStorageProvider();

/** Generates a non-guessable private storage key scoped to owner and conversation. */
export function createStorageKey(
  ownerId: string,
  conversationId: string,
  ext: string
): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  return `${ownerId}/${conversationId}/${crypto.randomUUID()}.${safeExt}`;
}
