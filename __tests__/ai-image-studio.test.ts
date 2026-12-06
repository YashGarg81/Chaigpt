import { describe, expect, it } from "bun:test";
import {
  parseImageStudioInput,
  validateGeneratedImage,
  validateSourceImageName,
} from "@/features/images/utils/image-studio";

describe("AI Image Studio", () => {
  it("validates prompt, operation and output settings", () => {
    expect(parseImageStudioInput({
      kind: "TEXT_TO_IMAGE",
      prompt: "A tea shop at night",
      size: "1024x1024",
      quality: "medium",
      outputFormat: "png",
      background: "auto",
      variationCount: 2,
    })).toHaveProperty("data");

    expect(parseImageStudioInput({
      kind: "TEXT_TO_IMAGE",
      prompt: "",
    })).toHaveProperty("error");

    expect(parseImageStudioInput({
      kind: "TEXT_TO_IMAGE",
      prompt: "Test",
      outputFormat: "gif",
    })).toHaveProperty("error");

    expect(parseImageStudioInput({
      kind: "TEXT_TO_IMAGE",
      prompt: "Test",
      outputFormat: "webp",
      background: "transparent",
    })).toHaveProperty("data");

    expect(parseImageStudioInput({
      kind: "TEXT_TO_IMAGE",
      prompt: "Test",
      variationCount: 5,
    })).toHaveProperty("error");
  });

  it("validates source and provider image magic bytes", () => {
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("payload"),
    ]);
    expect(validateSourceImageName("source.png", png)).toEqual({
      mimeType: "image/png",
      ext: "png",
    });
    expect(validateGeneratedImage(png).mimeType).toBe("image/png");
    expect(() => validateSourceImageName("source.gif", png)).toThrow("valid PNG");
  });
});
