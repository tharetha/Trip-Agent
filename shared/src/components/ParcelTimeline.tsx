import { AlertTriangle, CheckCircle2, Circle } from "lucide-react";
import type { ParcelStatus, ParcelTimelineEvent } from "../services/parcels.service";

const STEPS: { key: ParcelStatus; label: string; step: number }[] = [
  { key: "created", label: "Booked at Terminal", step: 1 },
  { key: "loaded", label: "Loaded on Bus", step: 1 },
  { key: "in_transit", label: "En Route", step: 2 },
  { key: "arrived", label: "Arrived at Destination", step: 3 },
  { key: "ready_for_pickup", label: "Ready for Pickup (OTP Sent)", step: 4 },
  { key: "picked_up", label: "Picked Up", step: 5 },
];

const ORDER: Record<string, number> = {
  created: 0,
  loaded: 1,
  in_transit: 2,
  arrived: 3,
  ready_for_pickup: 4,
  picked_up: 5,
  exception: 2,
  resolved: 3,
};

function fmtTime(iso: string) {
  try {
    return new Date(iso).toLocaleString("en-ZM", {
      timeZone: "Africa/Lusaka",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function ParcelTimeline({
  status,
  events,
}: {
  status: ParcelStatus;
  events: ParcelTimelineEvent[];
}) {
  const currentIdx = ORDER[status] ?? 0;
  const eventByType = new Map<string, ParcelTimelineEvent>();
  for (const ev of events) {
    eventByType.set(ev.event_type, ev);
  }

  return (
    <div className="space-y-3">
      {status === "exception" && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">Attention needed on this parcel</p>
            <p className="mt-0.5">
              {eventByType.get("exception")?.description || "An issue has been logged. Our team is investigating."}
            </p>
          </div>
        </div>
      )}

      <ol className="relative space-y-4 pl-6">
        {STEPS.filter((s) => s.key !== "created").map((step, idx, arr) => {
          const stepOrder = ORDER[step.key] ?? idx + 1;
          const completed = stepOrder < currentIdx || status === "picked_up";
          const active = stepOrder === currentIdx && status !== "picked_up";
          const ev = eventByType.get(step.key);
          const isLast = idx === arr.length - 1;

          return (
            <li key={step.key} className="relative">
              {!isLast && (
                <span
                  aria-hidden
                  className={`absolute -left-[17px] top-5 h-[calc(100%+4px)] w-0.5 ${
                    completed ? "bg-emerald-600" : "bg-border"
                  }`}
                />
              )}
              <span
                className={`absolute -left-6 top-0.5 flex h-4 w-4 items-center justify-center rounded-full ${
                  completed
                    ? "bg-emerald-600 text-white"
                    : active
                      ? "border-2 border-emerald-600 bg-background"
                      : "border border-muted-foreground/40 bg-background"
                }`}
              >
                {completed ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : active ? (
                  <span className="h-2 w-2 rounded-full bg-emerald-600" />
                ) : (
                  <Circle className="h-2.5 w-2.5 text-muted-foreground/40" />
                )}
              </span>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p
                    className={`text-sm font-medium ${
                      completed || active ? "text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {step.label}
                  </p>
                  {ev && (
                    <span className="text-[11px] text-muted-foreground">{fmtTime(ev.created_at)}</span>
                  )}
                </div>
                {ev?.description && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{ev.description}</p>
                )}
                {ev?.terminal_name && !ev.description.includes(ev.terminal_name) && (
                  <p className="text-[11px] text-muted-foreground">Terminal: {ev.terminal_name}</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {events.length > 0 && (
        <div className="border-t border-border/60 pt-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Full Event Log
          </p>
          <div className="space-y-1.5">
            {events.map((ev) => (
              <div key={ev.id} className="flex items-start justify-between gap-2 text-xs">
                <span className="text-foreground">{ev.description}</span>
                <span className="shrink-0 text-[10px] text-muted-foreground">{fmtTime(ev.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
