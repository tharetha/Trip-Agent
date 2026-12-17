import { MapPin } from "lucide-react";
import { day, liveLabel, time } from "../lib/bus";
import { gpsIsFresh } from "../lib/customer-trips";

export function TripTracking({
  trip,
}: {
  trip: {
    gps_latitude: number | null;
    gps_longitude: number | null;
    gps_updated_at: string | null;
    telemetry_heading?: number | null;
    telemetry_speed_kmh?: number | null;
    telemetry_altitude_m?: number | null;
    live_status: string;
    eta_at: string;
    delay_minutes: number;
  };
}) {
  const lat = trip.gps_latitude;
  const lon = trip.gps_longitude;
  const live = lat !== null && lon !== null && gpsIsFresh(trip.gps_updated_at);
  const eta = new Date(new Date(trip.eta_at).getTime() + trip.delay_minutes * 60000).toISOString();
  const stages = ["boarding", "departed", "arrived"];

  return (
    <section id="tracking" className="mt-8 border-t pt-6">
      <h2 className="flex items-center gap-2 text-2xl">
        <MapPin /> Bus tracking
      </h2>
      <p className="mt-2 text-sm">
        {liveLabel(trip.live_status)} · Operator ETA {time(eta)}
        {trip.delay_minutes > 0 ? ` · ${trip.delay_minutes} min delay` : ""}
      </p>
      <ol className="mt-4 grid grid-cols-3 gap-2 text-sm">
        {stages.map((s, i) => (
          <li
            key={s}
            className={`border-t-2 pt-2 ${
              stages.indexOf(trip.live_status) >= i
                ? "border-primary font-semibold"
                : "border-border text-muted-foreground"
            }`}
          >
            {liveLabel(s)}
          </li>
        ))}
      </ol>
      {live && lat !== null && lon !== null ? (
        <>
          <iframe
            title="Actual bus location"
            loading="lazy"
            className="mt-4 h-72 w-full rounded-lg border"
            src={`https://www.openstreetmap.org/export/embed.html?bbox=${lon - 0.025},${lat - 0.025},${lon + 0.025},${lat + 0.025}&layer=mapnik&marker=${lat},${lon}`}
          />
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>
              GPS updated {trip.gps_updated_at ? `${day(trip.gps_updated_at)} ${time(trip.gps_updated_at)}` : ""} · ETA provided by the operator.
            </span>
            {typeof trip.telemetry_speed_kmh === "number" && (
              <span>Speed: {Math.round(trip.telemetry_speed_kmh)} km/h</span>
            )}
            {typeof trip.telemetry_heading === "number" && (
              <span>Heading: {Math.round(trip.telemetry_heading)}°</span>
            )}
            {typeof trip.telemetry_altitude_m === "number" && (
              <span>Alt: {Math.round(trip.telemetry_altitude_m)} m</span>
            )}
          </div>
        </>
      ) : (
        <div className="mt-4 rounded-lg bg-secondary p-5">
          <p className="font-semibold">Live GPS tracking is currently unavailable</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {trip.gps_updated_at
              ? "The last location is out of date."
              : "This operator has not started live GPS sharing for this trip yet."}{" "}
            Departure, arrival and trip status are provided by the operator.
          </p>
        </div>
      )}
    </section>
  );
}
