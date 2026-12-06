import { describe, expect, test } from "bun:test";
import { shareSnapshotIsPermitted, ShareContinuationError } from "../features/share/actions/continue-shared-conversation";
import { hashSharePassword } from "../features/share/utils/tokens";

const base = { revokedAt: null as Date | null, expiresAt: null as Date | null, passwordHash: null as string | null };

describe("shareSnapshotIsPermitted", () => {
  test("active share passes", () => {
    expect(() => shareSnapshotIsPermitted(base, undefined)).not.toThrow();
  });
  test("revoked rejected 410", () => {
    try { shareSnapshotIsPermitted({ ...base, revokedAt: new Date() }, undefined); throw new Error("no"); }
    catch (e) { expect(e).toBeInstanceOf(ShareContinuationError); expect((e as ShareContinuationError).status).toBe(410); }
  });
  test("expired rejected 410", () => {
    try { shareSnapshotIsPermitted({ ...base, expiresAt: new Date(Date.now() - 1000) }, undefined); throw new Error("no"); }
    catch (e) { expect((e as ShareContinuationError).status).toBe(410); }
  });
  test("wrong password rejected 403", () => {
    const share = { ...base, passwordHash: hashSharePassword("secret") };
    try { shareSnapshotIsPermitted(share, "nope"); throw new Error("no"); }
    catch (e) { expect((e as ShareContinuationError).status).toBe(403); }
  });
  test("correct password passes", () => {
    const share = { ...base, passwordHash: hashSharePassword("secret") };
    expect(() => shareSnapshotIsPermitted(share, "secret")).not.toThrow();
  });
  test("missing password rejected when required", () => {
    const share = { ...base, passwordHash: hashSharePassword("secret") };
    expect(() => shareSnapshotIsPermitted(share, undefined)).toThrow();
  });
});
