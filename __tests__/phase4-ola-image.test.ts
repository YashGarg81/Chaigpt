import { expect, test } from "bun:test";
import {
  readOlaImage,
  validateOlaImageBuffer,
} from "@/features/maps/utils/read-ola-image";
import {
  isSafePublicUrl,
  safePinnedHttpsBuffer,
} from "@/features/search/utils/web-search";

test("accepts a bounded raster response and rejects unsupported or empty content", async () => {
  const payload = Uint8Array.of(255, 216, 255);
  const response = new Response(payload, { headers: { "Content-Type": "image/jpeg" } });
  expect(await readOlaImage(response)).toEqual({
    buf: Buffer.from(payload),
    contentType: "image/jpeg",
  });
  await expect(readOlaImage(new Response("<svg/>", {
    headers: { "Content-Type": "image/svg+xml" },
  }))).rejects.toThrow("unsupported image response");
  await expect(readOlaImage(new Response("", {
    headers: { "Content-Type": "image/jpeg" },
  }))).rejects.toThrow("empty image");
});

test("rejects mislabeled raster content and partial upstream responses", async () => {
  await expect(readOlaImage(new Response("<svg/>", {
    headers: { "Content-Type": "image/jpeg" },
  }))).rejects.toThrow("does not match");
  await expect(readOlaImage(new Response(Uint8Array.of(255, 216, 255), {
    status: 206,
    headers: { "Content-Type": "image/jpeg", "Content-Range": "bytes 0-2/10" },
  }))).rejects.toThrow("unsupported image response");
});

test.each([null, "1"])(
  "bounds bytes and cancels the upstream stream with Content-Length %j",
  async (length) => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8 * 1024 * 1024));
        controller.enqueue(new Uint8Array(1));
      },
      cancel() {
        cancelled = true;
      },
    });
    const headers = new Headers({ "Content-Type": "image/png" });
    if (length !== null) headers.set("Content-Length", length);
    await expect(readOlaImage(new Response(body, { headers }))).rejects.toThrow("size limit");
    expect(cancelled).toBe(true);
  }
);

test("validates pinned buffer bytes with the same MIME, size, and range rules", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff]);
  expect(validateOlaImageBuffer({
    status: 200,
    contentType: "image/jpeg; charset=binary",
    contentLength: "3",
    buf: jpeg,
  })).toEqual({ buf: jpeg, contentType: "image/jpeg" });
  expect(() => validateOlaImageBuffer({
    status: 206,
    contentType: "image/jpeg",
    contentRange: "bytes 0-2/10",
    buf: jpeg,
  })).toThrow("unsupported image response");
  expect(() => validateOlaImageBuffer({
    status: 200,
    contentType: "image/png",
    buf: jpeg,
  })).toThrow("does not match");
  expect(() => validateOlaImageBuffer({
    status: 200,
    contentType: "image/jpeg",
    contentLength: String(8 * 1024 * 1024 + 1),
    buf: jpeg,
  })).toThrow("size limit");
  expect(() => validateOlaImageBuffer({
    status: 200,
    contentType: "image/jpeg",
    buf: Buffer.alloc(8 * 1024 * 1024 + 1, 0xff),
  })).toThrow("size limit");
  expect(() => validateOlaImageBuffer({
    status: 200,
    contentType: "image/jpeg",
    buf: Buffer.alloc(0),
  })).toThrow("empty image");
});

test("rejects credential-bearing and non-allowlisted image URLs before network access", async () => {
  expect(isSafePublicUrl("https://user:pass@placeimages.olamaps.io/a.jpg")).toBe(false);
  await expect(safePinnedHttpsBuffer({
    url: "https://user:pass@placeimages.olamaps.io/a.jpg",
    allowedHostnames: ["placeimages.olamaps.io"],
  })).rejects.toThrow("Unsafe URL rejected");
  await expect(safePinnedHttpsBuffer({
    url: "https://evil.example/a.jpg",
    allowedHostnames: ["placeimages.olamaps.io"],
  })).rejects.toThrow("Hostname not allowlisted");
  await expect(safePinnedHttpsBuffer({
    url: "https://127.0.0.1/a.jpg",
    allowedHostnames: ["127.0.0.1"],
  })).rejects.toThrow("Unsafe URL rejected");
});
