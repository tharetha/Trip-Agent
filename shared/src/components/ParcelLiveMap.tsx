import { useState } from "react";
import { Crosshair, MapPin, Minus, Package, Plus } from "lucide-react";
import { day, liveLabel, time } from "../lib/bus";
import { gpsIsFresh } from "../lib/customer-trips";

export function ParcelLiveMap({
  status,
  lat,
  lon,
  gpsUpdatedAt,
  speedKmh,
  heading,
  liveStatus,
  etaAt,
  delayMinutes = 0,
}: {
  status: string;
  lat: number | null;
  lon: number | null;
  gpsUpdatedAt: string | null;
  speedKmh?: number | null;
  heading?: number | null;
  liveStatus?: string | null;
  etaAt?: string | null;
  delayMinutes?: number | null;
}) {
  const [zoom, setZoom] = useState(12);
  const [expanded, setExpanded] = useState(false);

  const isLoaded = status !== "created";
  if (!isLoaded) {
    return (
      <div className="rounded-2xl border border-amber-300/70 bg-amber-50 p-4 text-xs text-amber-950">
        <div className="flex items-start gap-2.5">
          <Package className="mt-0.5 size-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-bold">Parcel has not yet been loaded</p>
            <p className="mt-1 leading-relaxed text-amber-900">
              Live map tracking cannot be displayed until the driver or conductor scans your
              parcel onto the bus at loading/boarding.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const hasLiveGps = lat !== null && lon !== null && gpsIsFresh(gpsUpdatedAt);
  const delta = Math.max(0.004, 0.35 / Math.pow(2, zoom - 9));
  const etaStr =
    etaAt && !Number.isNaN(new Date(etaAt).getTime())
      ? time(new Date(new Date(etaAt).getTime() + (delayMinutes ?? 0) * 60_000).toISOString())
      : null;

  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className={`relative w-full ${expanded ? "h-[46vh]" : "h-[28vh] min-h-[210px]"}`}>
        {hasLiveGps && lat !== null && lon !== null ? (
          <>
            <iframe
              key={`${lat.toFixed(4)}-${lon.toFixed(4)}-${zoom}`}
              title="Live parcel bus location"
              loading="lazy"
              className="h-full w-full border-0"
              src={`https://www.openstreetmap.org/export/embed.html?bbox=${lon - delta},${lat - delta},${lon + delta},${lat + delta}&layer=mapnik&marker=${lat},${lon}`}
            />
            <div className="absolute right-2.5 top-2.5 flex flex-col gap-1.5">
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(17, z + 1))}
                className="flex size-9 items-center justify-center rounded-xl border bg-white/95 text-foreground shadow-sm active:scale-95"
              >
                <Plus className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(7, z - 1))}
                className="flex size-9 items-center justify-center rounded-xl border bg-white/95 text-foreground shadow-sm active:scale-95"
              >
                <Minus className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Reset zoom"
                onClick={() => setZoom(12)}
                className="flex size-9 items-center justify-center rounded-xl border bg-white/95 text-foreground shadow-sm active:scale-95"
              >
                <Crosshair className="size-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="absolute bottom-2.5 left-2.5 rounded-lg border bg-white/95 px-2.5 py-1 text-[10px] font-bold text-foreground shadow-sm"
            >
              {expanded ? "Compact map" : "Expand map"}
            </button>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center bg-secondary/70 px-5 text-center">
            <MapPin className="mb-2 size-7 text-primary" />
            <p className="text-sm font-semibold">Live GPS signal pending</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {gpsUpdatedAt
                ? `Last ping was ${day(gpsUpdatedAt)} ${time(gpsUpdatedAt)} (out of date).`
                : "Your parcel is loaded! The live bus pin will appear as soon as the driver starts GPS tracking."}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-background px-3.5 py-2 text-[11px] text-muted-foreground">
        <span className="font-semibold text-foreground">
          {liveLabel(liveStatus || "on_time")}
          {etaStr ? ` · ETA ${etaStr}` : ""}
        </span>
        <div className="flex flex-wrap gap-2">
          {hasLiveGps && gpsUpdatedAt && <span>Updated {time(gpsUpdatedAt)}</span>}
          {typeof speedKmh === "number" && <span>{Math.round(speedKmh)} km/h</span>}
          {typeof heading === "number" && <span>{Math.round(heading)}°</span>}
          <span>Zoom {zoom}x</span>
        </div>
      </div>
    </div>
  );
}
