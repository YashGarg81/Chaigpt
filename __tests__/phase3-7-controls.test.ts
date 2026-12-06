import { describe, expect, it } from "bun:test";
import {
  MAX_SYSTEM_PROMPT_CHARS,
  SUPPORTED_CHAT_MODELS,
  validateChatControlsInput,
} from "@/features/conversation/utils/chat-controls";
import { DEFAULT_CHAT_MODEL, resolveChatModelId } from "@/features/ai/utils/model";

describe("Phase 3.7: Advanced Chat Controls", () => {
  it("accepts supported models and valid custom system prompts", () => {
    const res = validateChatControlsInput({
      model: "openrouter/free",
      systemPrompt: "  Always respond concisely in TypeScript.  ",
    });
    expect(res.valid).toBe(true);
    expect(res.model).toBe("openrouter/free");
    expect(res.systemPrompt).toBe("Always respond concisely in TypeScript.");
  });

  it("rejects unsupported models and oversized or non-string system prompts", () => {
    const badModel = validateChatControlsInput({ model: "evil/unlisted-model" });
    expect(badModel.valid).toBe(false);

    const oversized = validateChatControlsInput({
      systemPrompt: "a".repeat(MAX_SYSTEM_PROMPT_CHARS + 1),
    });
    expect(oversized.valid).toBe(false);

    const nonString = validateChatControlsInput({
      systemPrompt: 12345,
    });
    expect(nonString.valid).toBe(false);
  });

  it("normalizes empty model or systemPrompt to null", () => {
    const res = validateChatControlsInput({ model: "", systemPrompt: "   " });
    expect(res.valid).toBe(true);
    expect(res.model).toBeNull();
    expect(res.systemPrompt).toBeNull();
  });

  it("validates all SUPPORTED_CHAT_MODELS ids", () => {
    for (const { id } of SUPPORTED_CHAT_MODELS) {
      const res = validateChatControlsInput({ model: id });
      expect(res.valid).toBe(true);
      expect(res.model).toBe(id);
    }
  });

  it("falls back to the default when a persisted model was retired", () => {
    expect(resolveChatModelId("google/gemini-2.5-flash")).toBe(DEFAULT_CHAT_MODEL);
    expect(resolveChatModelId(null)).toBe(DEFAULT_CHAT_MODEL);
  });
});
