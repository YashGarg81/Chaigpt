import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import { GET as connectGet } from "@/app/api/integrations/github/connect/route";
import { GET as callbackGet } from "@/app/api/integrations/github/callback/route";
import { POST as disconnectPost } from "@/app/api/integrations/github/disconnect/route";
import { GET as reposGet } from "@/app/api/integrations/github/repos/route";
import {
  decryptIntegrationToken,
  encryptIntegrationToken,
  reencryptIntegrationToken,
} from "@/lib/crypto/integration-tokens";

describe("Per-User GitHub OAuth Credential Encryption", () => {
  const testKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("encrypts and decrypts OAuth tokens with AES-256-GCM", () => {
    const payload = encryptIntegrationToken("ghu_test_token_12345", { key: testKey, keyVersion: 1 });
    expect(payload.encrypted).not.toContain("ghu_test_token_12345");
    expect(payload.iv).toBeTruthy();
    expect(payload.authTag).toBeTruthy();
    expect(payload.keyVersion).toBe(1);

    const decrypted = decryptIntegrationToken(payload, { key: testKey });
    expect(decrypted).toBe("ghu_test_token_12345");
  });

  it("rejects tampered ciphertext or wrong encryption key", () => {
    const payload = encryptIntegrationToken("ghu_secret", { key: testKey });
    expect(() =>
      decryptIntegrationToken(
        { ...payload, authTag: Buffer.from("tampered-auth-tag!").toString("base64") },
        { key: testKey }
      )
    ).toThrow();

    const wrongKey = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    expect(() => decryptIntegrationToken(payload, { key: wrongKey })).toThrow();
  });

  it("supports versioned key rotation and rejects unknown key versions", () => {
    const keyV1 = testKey;
    const keyV2 = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";

    const v1Payload = encryptIntegrationToken("ghu_rotate_me", { key: keyV1, keyVersion: 1 });
    const v2Payload = reencryptIntegrationToken(v1Payload, 2, { fromKey: keyV1, toKey: keyV2 });
    expect(v2Payload.keyVersion).toBe(2);
    expect(decryptIntegrationToken(v2Payload, { key: keyV2 })).toBe("ghu_rotate_me");

    expect(() => decryptIntegrationToken({ ...v2Payload, keyVersion: 99 })).toThrow(
      "Unknown or unconfigured encryption key version: 99"
    );
  });

  it("rejects unauthenticated requests across all GitHub OAuth & repo routes", async () => {
    const connectRes = await connectGet();
    expect(connectRes.status).toBe(401);

    const callbackReq = new NextRequest("http://localhost:3000/api/integrations/github/callback?code=c&state=s");
    const callbackRes = await callbackGet(callbackReq);
    expect(callbackRes.status).toBe(401);

    const disconnectRes = await disconnectPost();
    expect(disconnectRes.status).toBe(401);

    const reposReq = new Request("http://localhost:3000/api/integrations/github/repos");
    const reposRes = await reposGet(reposReq);
    expect(reposRes.status).toBe(401);
  });
});
