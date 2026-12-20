/**
 * Unified Geolocation helper that uses Capacitor Geolocation when running on
 * Android/iOS native shells and falls back to standard browser navigator.geolocation.
 */

export interface GeoSample {
  latitude: number;
  longitude: number;
  heading: number | null;
  speedKmh: number | null;
  altitudeM: number | null;
}

interface CapGeolocationPlugin {
  requestPermissions?: () => Promise<unknown>;
  getCurrentPosition: (opts?: { enableHighAccuracy?: boolean; timeout?: number }) => Promise<{
    coords: {
      latitude: number;
      longitude: number;
      heading?: number | null;
      speed?: number | null;
      altitude?: number | null;
    };
  }>;
  watchPosition: (
    opts: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
    cb: (
      pos: {
        coords: {
          latitude: number;
          longitude: number;
          heading?: number | null;
          speed?: number | null;
          altitude?: number | null;
        };
      } | null,
      err?: unknown,
    ) => void,
  ) => Promise<string>;
  clearWatch: (opts: { id: string }) => Promise<void>;
}

function getCapGeo(): CapGeolocationPlugin | undefined {
  if (typeof window === "undefined") return undefined;
  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { Geolocation?: CapGeolocationPlugin } };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.()) return undefined;
  return cap.Plugins?.Geolocation;
}

function toSample(coords: {
  latitude: number;
  longitude: number;
  heading?: number | null;
  speed?: number | null;
  altitude?: number | null;
}): GeoSample {
  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    heading: typeof coords.heading === "number" && Number.isFinite(coords.heading) ? coords.heading : null,
    speedKmh:
      typeof coords.speed === "number" && Number.isFinite(coords.speed) ? coords.speed * 3.6 : null,
    altitudeM:
      typeof coords.altitude === "number" && Number.isFinite(coords.altitude) ? coords.altitude : null,
  };
}

export function startGeoTracking(
  onSample: (sample: GeoSample) => void,
  onError?: (err: string) => void,
): () => void {
  const capGeo = getCapGeo();
  let cancelled = false;

  if (capGeo) {
    let capWatchId: string | undefined;
    Promise.resolve(capGeo.requestPermissions?.())
      .then(() =>
        capGeo.watchPosition(
          { enableHighAccuracy: true, timeout: 15_000, maximumAge: 5_000 },
          (pos) => {
            if (!cancelled && pos) onSample(toSample(pos.coords));
          },
        ),
      )
      .then((id) => {
        if (cancelled) void capGeo.clearWatch({ id });
        else capWatchId = id;
      })
      .catch(() => onError?.("GPS permission denied or unavailable."));

    const interval = setInterval(() => {
      capGeo
        .getCurrentPosition({ enableHighAccuracy: true, timeout: 10_000 })
        .then((pos) => {
          if (!cancelled) onSample(toSample(pos.coords));
        })
        .catch(() => { });
    }, 15_000);

    return () => {
      cancelled = true;
      clearInterval(interval);
      if (capWatchId) void capGeo.clearWatch({ id: capWatchId });
    };
  }

  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    onError?.("Geolocation unavailable on this device.");
    return () => { };
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (!cancelled) onSample(toSample(pos.coords));
    },
    () => onError?.("Allow location permissions to share live bus GPS."),
    { enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000 },
  );

  const interval = setInterval(() => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!cancelled) onSample(toSample(pos.coords));
      },
      () => { },
      { enableHighAccuracy: true },
    );
  }, 15_000);

  return () => {
    cancelled = true;
    clearInterval(interval);
    navigator.geolocation.clearWatch(watchId);
  };
}

export async function captureSingleTapLocation(): Promise<{
  latitude: number;
  longitude: number;
} | null> {
  const capGeo = getCapGeo();
  if (capGeo) {
    try {
      const pos = await capGeo.getCurrentPosition({ enableHighAccuracy: false, timeout: 4_000 });
      return { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
    } catch {
      return null;
    }
  }
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return null;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 4_000, maximumAge: 60_000 },
    );
  });
}
