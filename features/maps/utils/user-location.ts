export interface UserLocation {
  latitude: number;
  longitude: number;
  capturedAt: number;
  accuracyMeters?: number;
}

export type LocationPermissionState = PermissionState | "unknown";

const MAX_LOCATION_AGE_MS = 2 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 30 * 1000;
const MAX_ACCURACY_METERS = 1_000;

export function requestsCurrentLocation(text: string): boolean {
  return /\b(?:near\s+(?:me|my\s+location)|nearby|around\s+(?:me|here|my\s+location)|near\s+here|close(?:st)?\s+to\s+(?:me|my\s+location)|nearest\s+to\s+(?:me|my\s+location)|close\s+by|my\s+current\s+location|where\s+i\s+am)\b/i.test(
    text
  );
}

export function getGeolocationErrorMessage(code: number): string {
  if (code === 1) {
    return "Location access is blocked in your browser or device settings, so no permission prompt will appear. Set this site's Location permission to Ask or Allow and enable device location services, then retry.";
  }
  if (code === 3) {
    return "Getting your current location timed out. Try again or specify an area.";
  }
  return "Your current location is unavailable. Try again or specify an area.";
}

export async function getGeolocationPermissionState(): Promise<LocationPermissionState> {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) {
    return "unknown";
  }

  const permission = await navigator.permissions.query({
    name: "geolocation",
  });
  return permission.state;
}

export function parseUserLocation(
  value: unknown,
  now = Date.now()
): UserLocation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const location = value as Record<string, unknown>;
  if (
    Object.keys(location).some(
      (key) => !["latitude", "longitude", "capturedAt", "accuracyMeters"].includes(key)
    ) ||
    typeof location.latitude !== "number" ||
    !Number.isFinite(location.latitude) ||
    location.latitude < -90 ||
    location.latitude > 90 ||
    typeof location.longitude !== "number" ||
    !Number.isFinite(location.longitude) ||
    location.longitude < -180 ||
    location.longitude > 180 ||
    typeof location.capturedAt !== "number" ||
    !Number.isFinite(location.capturedAt) ||
    (location.accuracyMeters !== undefined &&
      (typeof location.accuracyMeters !== "number" ||
        !Number.isFinite(location.accuracyMeters) ||
        location.accuracyMeters < 0 ||
        location.accuracyMeters > MAX_ACCURACY_METERS))
  ) {
    return null;
  }

  const age = now - location.capturedAt;
  if (age > MAX_LOCATION_AGE_MS || age < -MAX_FUTURE_SKEW_MS) return null;

  return {
    latitude: location.latitude,
    longitude: location.longitude,
    capturedAt: location.capturedAt,
    ...(location.accuracyMeters !== undefined
      ? { accuracyMeters: location.accuracyMeters }
      : {}),
  };
}

export function requestCurrentBrowserLocation(): Promise<UserLocation> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.reject(
      new Error("This browser cannot provide your location. Specify a city or address instead.")
    );
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const now = Date.now();
        const rawTs = position.timestamp;
        if (typeof rawTs !== "number" || !Number.isFinite(rawTs)) {
          reject(new Error("Your browser returned a location without a valid timestamp. Try again or specify an area."));
          return;
        }
        const age = now - rawTs;
        if (age > MAX_LOCATION_AGE_MS || age < -MAX_FUTURE_SKEW_MS) {
          reject(new Error("Your browser returned a stale location reading. Try again or specify an area."));
          return;
        }
        const accuracy = position.coords.accuracy;
        if (
          typeof accuracy === "number" &&
          Number.isFinite(accuracy) &&
          accuracy > MAX_ACCURACY_METERS
        ) {
          reject(
            new Error(
              `Your current location accuracy (${Math.round(accuracy)}m) is too imprecise for a nearby search. Try again or specify an area.`
            )
          );
          return;
        }
        const location = parseUserLocation(
          {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            capturedAt: rawTs,
            ...(typeof accuracy === "number" && Number.isFinite(accuracy)
              ? { accuracyMeters: accuracy }
              : {}),
          },
          now
        );
        if (!location) {
          reject(new Error("Your browser returned an invalid location. Try again or specify an area."));
          return;
        }
        resolve(location);
      },
      (error) => {
        reject(new Error(getGeolocationErrorMessage(error.code)));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 }
    );
  });
}
