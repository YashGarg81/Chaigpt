import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { olaSpeedLimits } from "@/features/realtime/providers/ola-maps";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { SafePinnedHttpStatusError } from "@/features/search/utils/web-search";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { prisma } from "@/lib/db";

const context = { userId: "speed_user", requestId: "speed_request" };
const originalKey = process.env.OLA_MAPS_API_KEY;
const originalUpsert = prisma.externalApiUsage.upsert;

beforeEach(() => {
  process.env.OLA_MAPS_API_KEY = "test_speed_key";
  prisma.externalApiUsage.upsert = (async () => ({ id: "speed_usage" })) as never;
  setProviderPolicyRedisForTests({
    eval: async () => 1,
    zrem: async () => 1,
    get: async () => null,
    set: async () => "OK",
    del: async () => 1,
    incr: async () => 1,
    pexpire: async () => 1,
  } as never);
});

afterEach(() => {
  setRealtimeJsonTransportForTests(null);
  setProviderPolicyRedisForTests(null);
  prisma.externalApiUsage.upsert = originalUpsert;
  if (originalKey === undefined) delete process.env.OLA_MAPS_API_KEY;
  else process.env.OLA_MAPS_API_KEY = originalKey;
});

describe("Phase 4-L: speed limits normalisation and provider errors", () => {
  it("returns supported speed limits with snapped points and no warning", async () => {
    let requested: URL | null = null;
    setRealtimeJsonTransportForTests(async ({ url }) => {
      requested = new URL(url);
      return {
        status: "SUCCESS",
        snappedPoints: [
          { location: { latitude: 28.6, longitude: 77.2 }, originalIndex: 0 },
          { location: { latitude: 28.61, longitude: 77.21 }, originalIndex: 1 },
        ],
        speedLimits: [
          { originalIndex: 0, speedLimit: 40 },
          { originalIndex: 1, speedLimit: 60 },
        ],
      };
    });

    const result = await olaSpeedLimits([
      { latitude: 28.6, longitude: 77.2 },
      { latitude: 28.61, longitude: 77.21 },
    ], context);

    expect(requested!.searchParams.get("points")).toBe("28.6,77.2|28.61,77.21");
    expect(requested!.searchParams.get("snapStrategy")).toBe("snaptoroad");
    expect(result.data).toEqual({
      status: "SUCCESS",
      snappedPoints: [
        { latitude: 28.6, longitude: 77.2, originalIndex: 0 },
        { latitude: 28.61, longitude: 77.21, originalIndex: 1 },
      ],
      speedLimits: [
        { originalIndex: 0, speedLimitKmh: 40 },
        { originalIndex: 1, speedLimitKmh: 60 },
      ],
    });
    expect(result.warnings).toEqual([]);
  });

  it("reports missing limits, duplicates, and out-of-range entries without estimating", async () => {
    setRealtimeJsonTransportForTests(async () => ({
      status: "PARTIAL",
      snappedPoints: [
        { location: { latitude: 28.6, longitude: 77.2 }, originalIndex: 0 },
        { location: { latitude: 28.61, longitude: 77.21 }, originalIndex: 1 },
        { location: { latitude: 28.62, longitude: 77.22 }, originalIndex: 2 },
      ],
      speedLimits: [
        { originalIndex: 0, speedLimit: 40 },
        { originalIndex: 0, speedLimit: 45 },
        { originalIndex: 1, speedLimit: 0 },
        { originalIndex: 2, speedLimit: 500 },
        { originalIndex: 9, speedLimit: 50 },
        { originalIndex: 1, speedLimit: 55 },
      ],
    }));

    const result = await olaSpeedLimits([
      { latitude: 28.6, longitude: 77.2 },
      { latitude: 28.61, longitude: 77.21 },
      { latitude: 28.62, longitude: 77.22 },
    ], context, "nearestroad");

    expect(result.data.speedLimits).toEqual([
      { originalIndex: 0, speedLimitKmh: 40 },
      { originalIndex: 1, speedLimitKmh: 55 },
    ]);
    expect(result.data.status).toBe("PARTIAL");
    expect(result.warnings.join(" ")).toContain("partial speed-limit");
    expect(result.warnings.join(" ")).toContain("2 of 3 snapped points");
  });

  it("states clearly when no point could be snapped", async () => {
    setRealtimeJsonTransportForTests(async () => ({
      status: "FAILED",
      snappedPoints: [],
      speedLimits: [],
    }));

    const result = await olaSpeedLimits([{ latitude: 28.6, longitude: 77.2 }], context);
    expect(result.data.snappedPoints).toEqual([]);
    expect(result.data.speedLimits).toEqual([]);
    expect(result.warnings.join(" ")).toContain("could not snap any requested point");
    expect(result.warnings.join(" ")).not.toContain("zero");
  });

  it("states clearly when points snapped but no limit was returned", async () => {
    setRealtimeJsonTransportForTests(async () => ({
      status: "SUCCESS",
      snappedPoints: [{ location: { latitude: 28.6, longitude: 77.2 }, originalIndex: 0 }],
      speedLimits: [],
    }));

    const result = await olaSpeedLimits([{ latitude: 28.6, longitude: 77.2 }], context);
    expect(result.warnings.join(" ")).toContain("snapped 1 point(s) but returned no speed-limit values");
  });

  it("classifies provider coverage/snap failures without claiming a limit", async () => {
    setRealtimeJsonTransportForTests(async () => {
      throw new SafePinnedHttpStatusError(
        400,
        null,
        "Requested points could not be snapped"
      );
    });

    await expect(olaSpeedLimits([{ latitude: 28.6, longitude: 77.2 }], context))
      .rejects.toMatchObject({
        code: "PROVIDER_UNAVAILABLE",
        message: "Provider could not use the requested points: Requested points could not be snapped",
        httpStatus: 400,
        transient: false,
      });
  });

  it("classifies auth, licensing, invalid input, timeout, and rate-limit responses", async () => {
    const cases: Array<{
      error: SafePinnedHttpStatusError;
      expected: Record<string, unknown>;
    }> = [
      {
        error: new SafePinnedHttpStatusError(401, null, "SESSION_ID_NOT_FOUND"),
        expected: { code: "AUTH_CONFIG_ERROR" },
      },
      {
        error: new SafePinnedHttpStatusError(403, null, "API key is not subscribed to this API"),
        expected: { code: "LICENSING_BLOCKED" },
      },
      {
        error: new SafePinnedHttpStatusError(400, null, "Invalid parameter: points is malformed"),
        expected: { code: "INVALID_INPUT" },
      },
      {
        error: new SafePinnedHttpStatusError(408, null, null),
        expected: { code: "TIMEOUT", transient: true },
      },
      {
        error: new SafePinnedHttpStatusError(429, "60", "Too many requests"),
        expected: { code: "RATE_LIMITED", retryAfter: "60", transient: true },
      },
      {
        error: new SafePinnedHttpStatusError(404, null, "Endpoint not found"),
        expected: { code: "PROVIDER_UNAVAILABLE", transient: false },
      },
    ];

    for (const testCase of cases) {
      setRealtimeJsonTransportForTests(async () => {
        throw testCase.error;
      });
      await expect(olaSpeedLimits([{ latitude: 28.6, longitude: 77.2 }], context))
        .rejects.toMatchObject(testCase.expected);
    }
  });

  it("validates point count and snap strategy before any provider call", async () => {
    let calls = 0;
    setRealtimeJsonTransportForTests(async () => {
      calls += 1;
      return { status: "SUCCESS", snappedPoints: [], speedLimits: [] };
    });

    await expect(olaSpeedLimits([], context)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(olaSpeedLimits(
      Array.from({ length: 51 }, (_, index) => ({ latitude: 28.6 + index * 0.0001, longitude: 77.2 })),
      context
    )).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(olaSpeedLimits(
      [{ latitude: 28.6, longitude: 77.2 }],
      context,
      "teleport" as never
    )).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(calls).toBe(0);
  });
});
