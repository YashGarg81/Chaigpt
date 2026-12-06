import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";

function parseKeyMaterial(secret: string): Buffer {
  if (/^[0-9a-f]{64}$/i.test(secret)) {
    return Buffer.from(secret, "hex");
  }
  const b64 = Buffer.from(secret, "base64");
  if (b64.length === 32) {
    return b64;
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

function resolveKey(keyVersion = 1, rawKey?: string): Buffer {
  if (rawKey) return parseKeyMaterial(rawKey.trim());
  const versioned = process.env[`INTEGRATION_ENCRYPTION_KEY_V${keyVersion}`]?.trim();
  if (versioned) return parseKeyMaterial(versioned);
  if (keyVersion === 1) {
    const legacy = process.env.INTEGRATION_ENCRYPTION_KEY?.trim();
    if (legacy) return parseKeyMaterial(legacy);
  }
  throw new Error(`Unknown or unconfigured encryption key version: ${keyVersion}`);
}

export interface EncryptedTokenPayload {
  encrypted: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

export function encryptIntegrationToken(
  plaintext: string,
  opts?: { key?: string; keyVersion?: number }
): EncryptedTokenPayload {
  const keyVersion = opts?.keyVersion ?? 1;
  const key = resolveKey(keyVersion, opts?.key);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encrypted: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion,
  };
}

export function decryptIntegrationToken(
  payload: { encrypted: string; iv: string; authTag: string; keyVersion?: number },
  opts?: { key?: string }
): string {
  const key = resolveKey(payload.keyVersion ?? 1, opts?.key);
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(payload.iv, "base64"));
  decipher.setAuthTag(Buffer.from(payload.authTag, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.encrypted, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function reencryptIntegrationToken(
  payload: EncryptedTokenPayload,
  targetKeyVersion: number,
  opts?: { fromKey?: string; toKey?: string }
): EncryptedTokenPayload {
  const plaintext = decryptIntegrationToken(payload, { key: opts?.fromKey });
  return encryptIntegrationToken(plaintext, { key: opts?.toKey, keyVersion: targetKeyVersion });
}
