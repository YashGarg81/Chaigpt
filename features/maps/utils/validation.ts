import { RealtimeProviderError } from "@/features/realtime/types";

type MapsActionInput =
  | { action: "autocomplete"; query: string }
  | { action: "details"; placeId: string }
  | { action: "geocode"; query: string }
  | { action: "nearby"; latitude: number; longitude: number }
  | {
      action: "directions";
      originLat: number;
      originLng: number;
      destLat: number;
      destLng: number;
      mode: "driving" | "walking" | "bicycling" | "auto";
    };

export class MapsRequestBodyTooLargeError extends Error {
  constructor() {
    super("Maps request body exceeds the allowed size");
    this.name = "MapsRequestBodyTooLargeError";
  }
}

export class InvalidMapsRequestBodyEncodingError extends Error {
  constructor() {
    super("Maps request body is not valid UTF-8");
    this.name = "InvalidMapsRequestBodyEncodingError";
  }
}

export async function readMapsRequestBody(
  request: Request,
  maxBytes: number
): Promise<string> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError("maxBytes must be a positive safe integer");
  }
  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new MapsRequestBodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bodyBytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes);
  } catch {
    throw new InvalidMapsRequestBodyEncodingError();
  }
}

function invalidInput(message: string): never {
  throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", message, {
    transient: false,
  });
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalidInput("Request body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

function requireExactKeys(
  input: Record<string, unknown>,
  allowed: readonly string[]
): void {
  const unexpected = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unexpected.length > 0) {
    invalidInput(`Unexpected maps request properties: ${unexpected.join(", ")}`);
  }
}

function requireText(
  input: Record<string, unknown>,
  key: string,
  maxLength: number
): string {
  const value = input[key];
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maxLength
  ) {
    return invalidInput(`${key} must be a non-empty string of at most ${maxLength} characters`);
  }
  return value.trim();
}

function requireCoordinate(
  input: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number
): number {
  const value = input[key];
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < minimum ||
    value > maximum
  ) {
    return invalidInput(`${key} must be between ${minimum} and ${maximum}`);
  }
  return value;
}

export function validateMapsActionInput(value: unknown): MapsActionInput {
  const input = requireRecord(value);
  if (typeof input.action !== "string") {
    return invalidInput("Maps action is required");
  }

  switch (input.action) {
    case "autocomplete":
      requireExactKeys(input, ["action", "query"]);
      return {
        action: input.action,
        query: requireText(input, "query", 120),
      };
    case "details":
      requireExactKeys(input, ["action", "placeId"]);
      return {
        action: input.action,
        placeId: requireText(input, "placeId", 160),
      };
    case "geocode":
      requireExactKeys(input, ["action", "query"]);
      return {
        action: input.action,
        query: requireText(input, "query", 200),
      };
    case "nearby":
      requireExactKeys(input, ["action", "latitude", "longitude"]);
      return {
        action: input.action,
        latitude: requireCoordinate(input, "latitude", -90, 90),
        longitude: requireCoordinate(input, "longitude", -180, 180),
      };
    case "directions": {
      requireExactKeys(input, [
        "action",
        "originLat",
        "originLng",
        "destLat",
        "destLng",
        "mode",
      ]);
      const mode = input.mode ?? "driving";
      if (
        mode !== "driving" &&
        mode !== "walking" &&
        mode !== "bicycling" &&
        mode !== "auto"
      ) {
        return invalidInput("Unsupported travel mode");
      }
      return {
        action: input.action,
        originLat: requireCoordinate(input, "originLat", -90, 90),
        originLng: requireCoordinate(input, "originLng", -180, 180),
        destLat: requireCoordinate(input, "destLat", -90, 90),
        destLng: requireCoordinate(input, "destLng", -180, 180),
        mode,
      };
    }
    default:
      return invalidInput("Unsupported maps action");
  }
}
