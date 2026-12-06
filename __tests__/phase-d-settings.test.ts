import { describe, expect, it } from "bun:test";
import { isSettingsSection, SETTINGS_SECTIONS } from "@/features/settings/sections";
import { validateProfileUpdate } from "@/features/dashboard/utils/profile-validation";
import { resolveDefaultModel } from "@/features/conversation/utils/default-model";

describe("Phase D settings boundaries", () => {
  it("exposes only implemented settings sections and rejects unknown sections", () => {
    expect(SETTINGS_SECTIONS.map((section) => section.slug)).toEqual([
      "general", "personalization", "voice", "data-controls", "account", "keyboard", "appearance",
    ]);
    expect(isSettingsSection("appearance")).toBe(true);
    expect(isSettingsSection("billing")).toBe(false);
    expect(isSettingsSection("trusted-contact")).toBe(false);
  });

  it("validates supported profile values and rejects unsupported theme or model", () => {
    expect(validateProfileUpdate({ firstName: "  Ada  ", bio: "hello", themePreference: "dark", defaultModel: "openrouter/free" })).toMatchObject({
      valid: true,
      data: { firstName: "Ada", bio: "hello", themePreference: "dark", defaultModel: "openrouter/free" },
    });
    expect(validateProfileUpdate({ themePreference: "neon" }).valid).toBe(false);
    expect(validateProfileUpdate({ defaultModel: "not-a-model" }).valid).toBe(false);
    expect(validateProfileUpdate({ bio: "x".repeat(501) }).valid).toBe(false);
  });

  it("uses a supported saved default model for each new conversation", () => {
    expect(resolveDefaultModel("anthropic/claude-sonnet-4.5")).toBe("anthropic/claude-sonnet-4.5");
    expect(resolveDefaultModel(null)).toBe("openrouter/free");
    expect(resolveDefaultModel("retired/model")).toBe("openrouter/free");
  });
});
