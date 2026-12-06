export interface UserLocation {
  latitude: number;
  longitude: number;
  capturedAt: number;
  accuracyMeters?: number;
}

export type LocationPermissionState = PermissionState | "unknown";

const MAX_LOCATION_AGE_MS = 2 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 30 * 1000;
// Desktop browsers (and many laptops) have no GPS and fall back to Wi-Fi/IP
// positioning, whose accuracy is routinely several kilometres. Rejecting those
// made "near me" look broken (the location was fetched but discarded). Accept
// anything within a sane bound and let the model narrow the search radius.
const MAX_ACCURACY_METERS = 50_000;

// Near-me phrasings. Deliberately requires reference to the user's own
// location ("me"/"my ..."/"here") OR a "find me the nearest/closest ..."
// request WITHOUT an explicit area, so explicit-area queries ("nearest
// pharmacy in Kolkata", "cafes near downtown") do NOT trigger device location.
const NEAR_ME_PATTERN = new RegExp(
  [
    // "near me" / "near here" and "near my area/city/..."
    "near\\s+(?:me|here)",
    "near\\s+my\\s+(?:current\\s+)?(?:location|place|house|home|address|area|city|town|neighbourhood|neighborhood|region)",
    "nearby",
    "around\\s+(?:me|here)",
    "around\\s+my\\s+(?:current\\s+)?(?:location|place|area|house|home|address|city|town|neighbourhood|neighborhood|region)",
    "in\\s+my\\s+(?:current\\s+)?(?:area|city|town|neighbourhood|neighborhood|region|location)",
    "my\\s+(?:area|city|town|neighbourhood|neighborhood|region)",
    "closest\\s+to\\s+(?:me|my\\s+(?:current\\s+)?(?:location|place|area))",
    "nearest\\s+to\\s+(?:me|my\\s+(?:current\\s+)?(?:location|place|area))",
    "close\\s+to\\s+(?:me|my\\s+(?:current\\s+)?(?:location|place|area))",
    "close\\s+by",
    // "where am I" (correct word order) and the older "where I am" phrasing.
    "where\\s+(?:am\\s+i|i\\s+am)",
    "locate\\s+me",
    // Any spelling of the user's own current/live/real-time location.
    "(?:use|share)\\s+(?:my|the)?\\s*(?:current|live|real[\\s-]?time|present)?\\s*location",
    "(?:my|the)\\s+(?:current|live|real[\\s-]?time|present|exact)\\s+location",
    "(?:current|live|real[\\s-]?time|present)\\s+location",
    "my\\s+location",
    "what'?s\\s+(?:near|around)\\s+(?:me|here)",
    "places?\\s+(?:near|around)\\s+me",
    "find\\s+(?:me\\s+)?the\\s+(?:nearest|closest)",
    "find\\s+me\\s+(?:a|an|the)\\s+(?:nearest|closest)",
    // Weather asked relative to the user's own position.
    "weather\\s+(?:here|outside|near\\s+me|around\\s+here)",
  ].join("|"),
  "i"
);

export function requestsCurrentLocation(text: string): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  return NEAR_ME_PATTERN.test(text);
}

export function getGeolocationErrorMessage(code: number): string {
  if (code === 1) {
    return "Location access is blocked in your browser or device settings, so no permission prompt will appear. Set this site's Location permission to Ask or Allow and enable device location services, then retry.";
  }
  if (code === 3) {
    return "Getting your current location timed out. Try again or specify an area.";
  }
  return "Your current location is unavailable. Check that device location services are turned on for your operating system and browser, then retry or specify an area.";
}

export async function getGeolocationPermissionState(): Promise<LocationPermissionState> {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) {
    return "unknown";
  }

  try {
    const permission = await navigator.permissions.query({
      name: "geolocation",
    });
    return permission.state;
  } catch {
    // Some browsers (notably older Safari) throw for the geolocation name or
    // for unsecured origins. Treat it as unknown and let getCurrentPosition
    // surface the real error instead of blocking the whole send.
    return "unknown";
  }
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

/** Validate a raw `GeolocationPosition` and convert it to our location shape. */
function readBrowserPosition(position: GeolocationPosition): UserLocation {
  const now = Date.now();
  const rawTs = position.timestamp;
  if (typeof rawTs !== "number" || !Number.isFinite(rawTs)) {
    throw new Error("Your browser returned a location without a valid timestamp. Try again or specify an area.");
  }
  const age = now - rawTs;
  if (age > MAX_LOCATION_AGE_MS || age < -MAX_FUTURE_SKEW_MS) {
    throw new Error("Your browser returned a stale location reading. Try again or specify an area.");
  }
  const accuracy = position.coords.accuracy;
  if (typeof accuracy === "number" && !Number.isFinite(accuracy)) {
    throw new Error("Your current location accuracy could not be determined. Try again or specify an area.");
  }
  if (
    typeof accuracy === "number" &&
    Number.isFinite(accuracy) &&
    accuracy > MAX_ACCURACY_METERS
  ) {
    throw new Error(
      `Your current location is too imprecise for a nearby search (about ${Math.round(accuracy / 1000)} km off). Try again in a moment or specify an area.`
    );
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
    throw new Error("Your browser returned an invalid location. Try again or specify an area.");
  }
  return location;
}

/**
 * Ask the browser for a fresh, real-time location reading.
 *
 * Strategy: try high accuracy first (GPS / precise). If that fails for a reason
 * other than an explicit permission denial — timeout, position unavailable, a
 * stale reading, or a reading too imprecise to search with — fall back to a
 * normal-accuracy reading instead of failing outright. Desktops without GPS
 * commonly land in one of those cases even though Wi-Fi/IP positioning works.
 * `maximumAge: 0` on the precise attempt prevents returning a cached fix.
 */
// A successful fix is reused for a short window. Asking twice in a row (e.g.
// "near me" then "Use my location" on the maps page) should not trigger two
// prompts, and a fix captured moments ago is still "real time".
const LOCATION_REUSE_MS = 30 * 1000;
let lastKnownLocation: UserLocation | null = null;

/** The most recent successful browser fix, if it is still fresh. */
export function getLastKnownLocation(now = Date.now()): UserLocation | null {
  if (!lastKnownLocation) return null;
  const age = now - lastKnownLocation.capturedAt;
  if (age > LOCATION_REUSE_MS || age < -MAX_FUTURE_SKEW_MS) {
    lastKnownLocation = null;
    return null;
  }
  return lastKnownLocation;
}

/** Forget the cached fix (tests, or after a permission change). */
export function clearLastKnownLocation(): void {
  lastKnownLocation = null;
}

const LOCATION_CANCELLED_MESSAGE = "Location request was cancelled.";

export async function requestCurrentBrowserLocation(
  reuseRecentFix = false,
  signal?: AbortSignal
): Promise<UserLocation> {
  if (signal?.aborted) throw new Error(LOCATION_CANCELLED_MESSAGE);
  // Browsers only expose geolocation on secure origins. Without this check the
  // failure surfaces as a generic "denied/unavailable" error that looks like a
  // bug in the app rather than an insecure connection.
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return Promise.reject(
      new Error(
        "Location access requires a secure connection. Open ChaiGPT over HTTPS (or on localhost) and try again."
      )
    );
  }
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.reject(
      new Error("This browser cannot provide your location. Specify a city or address instead.")
    );
  }

  if (reuseRecentFix) {
    const permission = await getGeolocationPermissionState();
    if (signal?.aborted) throw new Error(LOCATION_CANCELLED_MESSAGE);
    if (permission === "granted") {
      const cached = getLastKnownLocation();
      if (cached) return cached;
    } else {
      clearLastKnownLocation();
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let abortHandler: (() => void) | null = null;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (abortHandler) signal?.removeEventListener("abort", abortHandler);
      fn();
    };

    const attempt = (highAccuracy: boolean) => {
      if (settled) return;
      const fallBack = (error: Error) => {
        if (settled) return;
        if (highAccuracy) {
          attempt(false);
        } else {
          finish(() => reject(error));
        }
      };

      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (settled) return;
          let location: UserLocation;
          try {
            location = readBrowserPosition(position);
          } catch (error) {
            // A precise attempt can return an unusable fix (stale or far too
            // imprecise). Retry once at normal accuracy before giving up.
            fallBack(
              error instanceof Error ? error : new Error(getGeolocationErrorMessage(2))
            );
            return;
          }
          lastKnownLocation = location;
          finish(() => resolve(location));
        },
        (error) => {
          if (settled) return;
          // PERMISSION_DENIED is terminal: retrying cannot prompt again.
          if (error.code === 1) {
            clearLastKnownLocation();
            finish(() => reject(new Error(getGeolocationErrorMessage(error.code))));
            return;
          }
          fallBack(new Error(getGeolocationErrorMessage(error.code)));
        },
        {
          enableHighAccuracy: highAccuracy,
          maximumAge: highAccuracy ? 0 : 30_000,
          timeout: highAccuracy ? 10_000 : 15_000,
        }
      );
    };

    abortHandler = () => {
      finish(() => reject(new Error(LOCATION_CANCELLED_MESSAGE)));
    };
    if (signal?.aborted) {
      abortHandler();
      return;
    }
    signal?.addEventListener("abort", abortHandler, { once: true });

    attempt(true);
  });
}
