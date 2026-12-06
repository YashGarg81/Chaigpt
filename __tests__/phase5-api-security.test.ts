import { describe, expect, it } from "bun:test";
import { validateProfileUpdate } from "@/features/dashboard/utils/profile-validation";

describe("Phase 5: Profile & Usage API Security and Model Precedence", () => {
  it("strips forged identity and role fields while preserving valid profile fields", () => {
    const res = validateProfileUpdate({
      id: "forged-user-id",
      clerkId: "forged-clerk-id",
      email: "attacker@example.com",
      role: "ADMIN",
      firstName: "Yash",
      bio: "Updated bio",
    } as unknown as Record<string, unknown>);

    expect(res.valid).toBe(true);
    expect(res.data).toBeDefined();
    expect(res.data).not.toHaveProperty("id");
    expect(res.data).not.toHaveProperty("clerkId");
    expect(res.data).not.toHaveProperty("email");
    expect(res.data).not.toHaveProperty("role");
    expect(res.data?.firstName).toBe("Yash");
    expect(res.data?.bio).toBe("Updated bio");
  });

  it("rejects invalid defaultModel, invalid themePreference, and oversized bio", () => {
    expect(validateProfileUpdate({ defaultModel: "invalid/model-xyz" }).valid).toBe(false);
    expect(validateProfileUpdate({ themePreference: "neon-pink" }).valid).toBe(false);
    expect(validateProfileUpdate({ bio: "x".repeat(5001) }).valid).toBe(false);
  });
});
