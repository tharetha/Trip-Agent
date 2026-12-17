import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { ClipboardList, Download, Lock, MessageSquare, Navigation, ScanLine, Users } from "lucide-react";
import {
  AMENITY_OPTIONS,
  BUS_TYPES,
  LIVE_STATUSES,
  day,
  formatSeatCode,
  kwacha,
  lusakaToIso,
  paymentLabel,
  time,
  type SeatMapConfig,
  type SeatTierConfig,
} from "@/lib/bus";
import { Button } from "@/components/ui/button";
import { authService } from "@/services/auth.service";
import { operatorService, type OperatorStaffMember } from "@/services/operator.service";

export const Route = createFileRoute("/_authenticated/operator")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Operator dashboard — Trip Agent" },
      { name: "description", content: "Manage bus trips, stops, prices and passenger bookings." },
      { property: "og:title", content: "Operator dashboard — Trip Agent" },
      { property: "og:description", content: "Bus operator dashboard." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Operator,
});

function Operator() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ["op-me"],
    queryFn: () => operatorService.getMe(),
  });

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await authService.logout();
    navigate({ to: "/auth", search: { redirect: "/" }, replace: true });
  }

  if (me.isLoading) return <main className="mx-auto max-w-6xl px-4 py-12">Loading…</main>;
  const op = me.data?.operator;
  const role = me.data?.role;

  if (op && (role === "driver" || role === "conductor")) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-3xl font-semibold">Mobile crew account ({role})</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          The Owner & Dispatcher portal is reserved for company owners and dispatchers. Use the
          dedicated Trip Agent Mobile App or the ticket verification tool for your shift.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button asChild>
            <Link to="/verify">
              <ScanLine className="size-4" /> Open QR verification
            </Link>
          </Button>
          <Button variant="outline" onClick={signOut}>
            Sign out
          </Button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">{op ? op.name : "Operator dashboard"}</h1>
          {op && (
            <p
              className={`text-sm ${
                op.approved ? "text-muted-foreground" : "font-bold text-destructive"
              }`}
            >
              {op.approved
                ? `Approved · ${role === "owner" ? "Owner Web Portal" : "Dispatcher Scoped Portal"}`
                : "Waiting for approval — your trips won't show to travellers yet"}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {op && (
            <Button asChild variant="outline">
              <Link to="/verify">
                <ScanLine className="size-4" /> Verify tickets
              </Link>
            </Button>
          )}
          {me.data?.isAdmin && (
            <Link to="/admin" className="rounded-full border px-4 py-2 text-sm font-semibold">
              Owner dashboard
            </Link>
          )}
          <button onClick={signOut} className="rounded-full border px-4 py-2 text-sm font-semibold">
            Sign out
          </button>
        </div>
      </div>
      {op && role ? (
        <Dashboard operatorId={op.id} role={role as "owner" | "dispatcher"} />
      ) : (
        <Register onDone={() => qc.invalidateQueries({ queryKey: ["op-me"] })} />
      )}
    </main>
  );
}

function Register({ onDone }: { onDone: () => void }) {
  return (
    <form
      className="mt-8 max-w-md space-y-3 rounded-2xl bg-card p-6 shadow-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        try {
          await operatorService.register({
            name: String(f.get("name")),
            phone: String(f.get("phone")),
          });
          toast.success("Company registered as Owner. We'll review it shortly.");
          onDone();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Registration failed");
        }
      }}
    >
      <h2 className="text-xl font-semibold">Register your bus company</h2>
      <input name="name" required placeholder="Company name (e.g. Mazhandu Family Bus)" className="input" />
      <input name="phone" required placeholder="Mobile Money / contact number" className="input" />
      <p className="text-xs text-muted-foreground">
        Travellers send Mobile Money payments to this number. Your account becomes the company Owner.
      </p>
      <button className="w-full rounded-xl bg-accent py-3 font-bold text-accent-foreground">
        Register
      </button>
    </form>
  );
}

type DashTab = "today" | "bookings" | "trips" | "new" | "templates" | "team" | "ledger";

function Dashboard({ operatorId, role }: { operatorId: string; role: "owner" | "dispatcher" }) {
  const [tab, setTab] = useState<DashTab>("today");
  const [activeCommsTrip, setActiveCommsTrip] = useState<string | null>(null);
  const [activeBlocksTrip, setActiveBlocksTrip] = useState<string | null>(null);
  const [activeManifestTrip, setActiveManifestTrip] = useState<string | null>(null);
  const qc = useQueryClient();

  const dashboard = useQuery({
    queryKey: ["op-dashboard", operatorId],
    refetchInterval: 30_000,
    queryFn: () => operatorService.getDashboard(0),
  });

  const staffQ = useQuery({
    queryKey: ["op-staff", operatorId],
    queryFn: () => operatorService.listStaff(),
  });

  const trips = dashboard.data?.trips ?? [];
  const all = dashboard.data?.bookings ?? [];
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["op-dashboard", operatorId] });
    qc.invalidateQueries({ queryKey: ["op-staff", operatorId] });
  };

  const active = all.filter((b) => b.status !== "cancelled");
  const revenue = active
    .filter((b) => b.payment_status === "paid")
    .reduce((s, b) => s + Number(b.total), 0);
  const pending = active.filter((b) => b.payment_status !== "paid").length;
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
  const todayTrips = trips.filter(
    (t) => new Date(t.depart_at).toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" }) === todayStr,
  );

  async function updBooking(id: string, patch: { status?: string; payment_status?: string }) {
    try {
      await operatorService.updateBooking(id, patch);
      toast.success("Saved");
      refresh();
    } catch {
      toast.error("Couldn't save");
    }
  }

  async function updTrip(
    id: string,
    patch: {
      live_status?: string;
      delay_minutes?: number;
      status?: string;
      driver_user_id?: string | null;
      conductor_user_id?: string | null;
    },
  ) {
    try {
      await operatorService.updateTrip(id, patch);
      toast.success("Saved");
      refresh();
    } catch {
      toast.error("Couldn't save");
    }
  }

  const tabs: readonly [DashTab, string][] =
    role === "owner"
      ? [
          ["today", "Today's departures"],
          ["bookings", "Bookings"],
          ["trips", "All trips & dispatch"],
          ["new", "+ New trip"],
          ["templates", "Schedules"],
          ["team", "Team"],
          ["ledger", "Reconciliation"],
        ]
      : [
          ["today", "Today's departures"],
          ["bookings", "Bookings"],
          ["trips", "All trips & dispatch"],
          ["new", "+ New trip"],
          ["templates", "Schedules"],
        ];

  const drivers = (staffQ.data ?? []).filter((s) => s.role === "driver");
  const conductors = (staffQ.data ?? []).filter((s) => s.role === "conductor");

  return (
    <>
      <div className="mt-6 grid gap-3 sm:grid-cols-4">
        <Stat k="Seats sold" v={String(active.reduce((s, b) => s + b.seats, 0))} />
        <Stat k="Confirmed revenue" v={kwacha(revenue)} />
        <Stat k="Payments to confirm" v={String(pending)} />
        <Stat k="Trips today" v={String(todayTrips.length)} />
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        {tabs.map(([k, l]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`rounded-full px-4 py-2 text-sm font-bold ${
              tab === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            }`}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === "new" && (
        <NewTrip
          operatorId={operatorId}
          role={role}
          drivers={drivers}
          conductors={conductors}
          onGoToTeam={() => setTab("team")}
          onDone={(msg) => {
            if (msg) toast.success(msg);
            refresh();
            setTab("trips");
          }}
        />
      )}

      {tab === "templates" && (
        <ScheduleTemplatesPanel
          drivers={drivers}
          conductors={conductors}
          onGenerated={refresh}
        />
      )}

      {tab === "team" && role === "owner" && (
        <TeamPanel staff={staffQ.data ?? []} onChanged={refresh} />
      )}

      {tab === "ledger" && role === "owner" && <ReconciliationPanel />}

      {(tab === "trips" || tab === "today") && (
        <div className="mt-6 space-y-4">
          {(tab === "today" ? todayTrips : trips).length === 0 && (
            <p className="text-muted-foreground">No trips here yet.</p>
          )}
          {(tab === "today" ? todayTrips : trips).map((t) => {
            const pax = active.filter((b) => b.trip_id === t.id);
            return (
              <article key={t.id} className="rounded-2xl border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-lg">
                      {t.origin} → {t.destination}
                      <span
                        className={`ml-2 rounded-full px-2 py-0.5 align-middle font-sans text-[11px] font-bold ${
                          t.service_mode === "enroute_segmented"
                            ? "bg-primary/10 text-primary"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {t.service_mode === "enroute_segmented" ? "Enroute (Segmented)" : "Direct Express"}
                      </span>
                      {t.schedule_template_id && (
                        <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 align-middle font-sans text-[11px] font-bold text-primary">
                          Weekly
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {day(t.depart_at)} · {time(t.depart_at)} → ETA {time(t.eta_at)} ·{" "}
                      {kwacha(t.price)} · {t.bus_type}
                      {t.bus_name ? ` · ${t.bus_name}` : ""}
                      {t.distance_km ? ` · ${t.distance_km} km` : ""}
                    </p>
                    <p className="text-sm">
                      {pax.reduce((s, b) => s + b.seats, 0)} booked + {t.seat_blocks?.length ?? 0}{" "}
                      blocked / {t.seats_total} seats
                    </p>
                    {t.gps_updated_at && (
                      <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <Navigation className="size-3.5" />
                        Telemetry ({time(t.gps_updated_at)}):{" "}
                        {t.gps_latitude?.toFixed(4)}, {t.gps_longitude?.toFixed(4)}
                        {typeof t.telemetry_speed_kmh === "number" &&
                          ` · ${Math.round(t.telemetry_speed_kmh)} km/h`}
                        {typeof t.telemetry_heading === "number" &&
                          ` · ${Math.round(t.telemetry_heading)}°`}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                      Pick-up:{" "}
                      {t.trip_stops
                        .filter((s) => s.kind === "pickup")
                        .map((s) => s.name)
                        .join(", ") || "—"}{" "}
                      · Drop-off:{" "}
                      {t.trip_stops
                        .filter((s) => s.kind === "dropoff")
                        .map((s) => s.name)
                        .join(", ") || "—"}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Live status"
                      value={t.live_status}
                      onChange={(e) => updTrip(t.id, { live_status: e.target.value })}
                      className="rounded-xl border bg-background px-3 py-2 text-sm"
                    >
                      {LIVE_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label="Delay minutes"
                      type="number"
                      min={0}
                      defaultValue={t.delay_minutes}
                      onBlur={(e) =>
                        Number(e.target.value) !== t.delay_minutes &&
                        updTrip(t.id, { delay_minutes: Number(e.target.value) })
                      }
                      className="w-24 rounded-xl border bg-background px-3 py-2 text-sm"
                      placeholder="Delay min"
                    />
                    <select
                      aria-label="Trip status"
                      value={t.status}
                      onChange={(e) => updTrip(t.id, { status: e.target.value })}
                      className="rounded-xl border bg-background px-3 py-2 text-sm"
                    >
                      <option value="scheduled">On sale</option>
                      <option value="closed">Sales closed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3 text-xs">
                  {drivers.length > 0 && (
                    <select
                      aria-label="Assigned driver"
                      value={t.driver_user_id ?? ""}
                      onChange={(e) =>
                        updTrip(t.id, { driver_user_id: e.target.value || null })
                      }
                      className="rounded-lg border bg-background px-2.5 py-1.5"
                    >
                      <option value="">Any driver</option>
                      {drivers.map((d) => (
                        <option key={d.user_id} value={d.user_id}>
                          Driver: {d.full_name || d.phone || d.email}
                        </option>
                      ))}
                    </select>
                  )}
                  {conductors.length > 0 && (
                    <select
                      aria-label="Assigned conductor"
                      value={t.conductor_user_id ?? ""}
                      onChange={(e) =>
                        updTrip(t.id, { conductor_user_id: e.target.value || null })
                      }
                      className="rounded-lg border bg-background px-2.5 py-1.5"
                    >
                      <option value="">Any conductor</option>
                      {conductors.map((c) => (
                        <option key={c.user_id} value={c.user_id}>
                          Conductor: {c.full_name || c.phone || c.email}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveBlocksTrip(activeBlocksTrip === t.id ? null : t.id)}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
                  >
                    <Lock className="size-3.5" /> Seat blocks ({t.seat_blocks?.length ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveCommsTrip(activeCommsTrip === t.id ? null : t.id)}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
                  >
                    <MessageSquare className="size-3.5" /> Dispatch radio
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveManifestTrip(activeManifestTrip === t.id ? null : t.id)}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold"
                  >
                    <ClipboardList className="size-3.5" /> Passenger manifest
                  </button>
                </div>

                {activeManifestTrip === t.id && (
                  <OperatorTripManifestPanel tripId={t.id} onStopUpdated={refresh} />
                )}

                {activeBlocksTrip === t.id && (
                  <SeatBlockManager
                    tripId={t.id}
                    seatsTotal={t.seats_total}
                    seatConfig={t.seat_config}
                    blocks={t.seat_blocks ?? []}
                    onChanged={refresh}
                  />
                )}

                {activeCommsTrip === t.id && <DispatchCommsPanel tripId={t.id} />}

                {tab === "today" && pax.length > 0 && (
                  <table className="mt-4 w-full text-left text-sm">
                    <thead className="text-xs uppercase text-muted-foreground">
                      <tr>
                        <th>Passenger</th>
                        <th>Seats</th>
                        <th>Pick-up</th>
                        <th>Paid</th>
                        <th>Boarded</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pax.map((b) => (
                        <tr key={b.id} className="border-t">
                          <td className="py-2">
                            {b.passenger_name}
                            <br />
                            <span className="text-xs text-muted-foreground">
                              {b.ticket_code} · {b.phone}
                            </span>
                          </td>
                          <td>
                            {b.seat_codes?.length ? b.seat_codes.join(", ") : b.seats}
                          </td>
                          <td>{b.pickup?.name ?? "—"}</td>
                          <td>{b.payment_status === "paid" ? "✓" : "—"}</td>
                          <td>
                            {b.status === "boarded" ? (
                              "Boarded"
                            ) : (
                              <Link to="/verify" className="underline">
                                Verify QR
                              </Link>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </article>
            );
          })}
        </div>
      )}

      {tab === "bookings" && (
        <div className="mt-6 space-y-3">
          {all.length === 0 && <p className="text-muted-foreground">No bookings yet.</p>}
          {all.map((b) => (
            <article
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4"
            >
              <div>
                <p className="font-semibold">
                  {b.passenger_name} ·{" "}
                  <a href={`tel:${b.phone}`} className="underline">
                    {b.phone}
                  </a>
                </p>
                <p className="text-sm text-muted-foreground">
                  {b.trips.origin} → {b.trips.destination} · {day(b.trips.depart_at)}{" "}
                  {time(b.trips.depart_at)} ·{" "}
                  {b.seat_codes?.length ? b.seat_codes.join(", ") : `${b.seats} seat(s)`} ·{" "}
                  {kwacha(b.total)}
                </p>
                <p className="text-xs text-muted-foreground">
                  Ticket {b.ticket_code} · {paymentLabel(b.payment_method)}
                  {b.payment_ref ? ` · Ref ${b.payment_ref}` : ""} · {b.pickup?.name ?? "—"} →{" "}
                  {b.dropoff?.name ?? "—"}
                  {b.hold_expires_at && b.payment_status === "pending" && b.status === "booked"
                    ? ` · Hold expires ${time(b.hold_expires_at)}`
                    : ""}
                </p>
              </div>
              <div className="flex gap-2">
                <select
                  aria-label="Payment"
                  value={b.payment_status}
                  onChange={(e) => updBooking(b.id, { payment_status: e.target.value })}
                  className="rounded-xl border bg-background px-3 py-2 text-sm"
                >
                  <option value="pending">Payment pending</option>
                  <option value="paid">Paid</option>
                  <option value="refunded">Refunded</option>
                </select>
                <select
                  aria-label="Booking status"
                  value={b.status}
                  onChange={(e) => updBooking(b.id, { status: e.target.value })}
                  className="rounded-xl border bg-background px-3 py-2 text-sm"
                >
                  <option value="booked">Booked</option>
                  {b.status === "boarded" && <option value="boarded">Boarded</option>}
                  <option value="no_show">No-show</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}

function OperatorTripManifestPanel({
  tripId,
  onStopUpdated,
}: {
  tripId: string;
  onStopUpdated: () => void;
}) {
  const [selectedStopSeq, setSelectedStopSeq] = useState<number | undefined>(undefined);
  const q = useQuery({
    queryKey: ["op-trip-manifest", tripId, selectedStopSeq ?? 0],
    refetchInterval: 20_000,
    queryFn: () => operatorService.getTripManifest(tripId, selectedStopSeq),
  });

  if (q.isLoading) return <p className="mt-3 text-xs text-muted-foreground">Loading passenger manifest…</p>;
  if (!q.data) return null;

  const { trip, stops, passengers } = q.data;
  const activeSeq = selectedStopSeq ?? trip.current_stop_sequence ?? 1;

  async function advance(event: "arrive" | "depart") {
    try {
      const res = await operatorService.advanceTripStop(tripId, activeSeq, event);
      toast.success(
        event === "arrive"
          ? `Marked arrived at Stop #${activeSeq}`
          : `Marked departed Stop #${activeSeq}${
              res.overstayFlagged ? ` (${res.overstayFlagged} overstay alert flagged)` : ""
            }`,
      );
      await q.refetch();
      onStopUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not advance stop");
    }
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl border bg-background p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-bold">
            Route Passenger Manifest · {trip.service_mode === "enroute_segmented" ? "Enroute (Segmented)" : "Direct Express"}
          </p>
          <p className="text-muted-foreground">
            Filter by stop to audit Due-to-Board, Onboard, Due-to-Disembark, Disembarked, and Overstay status.
          </p>
        </div>
        {stops.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeSeq}
              onChange={(e) => setSelectedStopSeq(Number(e.target.value))}
              className="rounded-lg border bg-card px-2.5 py-1 text-xs"
            >
              {stops.map((s) => (
                <option key={s.id} value={s.stop_sequence}>
                  #{s.stop_sequence} {s.name} ({s.stop_status})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => advance("arrive")}
              className="rounded-lg border px-2.5 py-1 font-semibold hover:bg-muted"
            >
              Mark arrived
            </button>
            <button
              type="button"
              onClick={() => advance("depart")}
              className="rounded-lg border px-2.5 py-1 font-semibold hover:bg-muted"
            >
              Mark departed
            </button>
          </div>
        )}
      </div>

      {passengers.length === 0 ? (
        <p className="text-muted-foreground">No confirmed digital tickets issued yet for this departure.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-1.5 pr-3">Seat</th>
                <th className="py-1.5 pr-3">Passenger</th>
                <th className="py-1.5 pr-3">Leg</th>
                <th className="py-1.5 pr-3">Status</th>
                <th className="py-1.5">Ref</th>
              </tr>
            </thead>
            <tbody>
              {passengers.map((p) => (
                <tr key={p.ticket_id} className="border-b last:border-0">
                  <td className="py-1.5 pr-3 font-bold">{p.seat_code}</td>
                  <td className="py-1.5 pr-3">{p.passenger_name}</td>
                  <td className="py-1.5 pr-3">
                    #{p.pickup_stop_sequence} {p.pickup_stop_name} → #{p.dropoff_stop_sequence} {p.dropoff_stop_name}
                  </td>
                  <td className="py-1.5 pr-3">
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold ${
                        p.manifest_bucket === "overstay"
                          ? "bg-destructive/15 text-destructive"
                          : p.manifest_bucket === "disembarked"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-secondary text-foreground"
                      }`}
                    >
                      {p.manifest_bucket.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="py-1.5 font-mono">{p.ticket_code}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-2xl bg-secondary p-4">
      <p className="text-xs uppercase text-muted-foreground">{k}</p>
      <p className="text-2xl font-bold">{v}</p>
    </div>
  );
}

function SeatBlockManager({
  tripId,
  seatsTotal,
  seatConfig,
  blocks,
  onChanged,
}: {
  tripId: string;
  seatsTotal: number;
  seatConfig: SeatMapConfig;
  blocks: { seat_no: number; seat_code: string; reason: string; note: string | null }[];
  onChanged: () => void;
}) {
  const [seatNo, setSeatNo] = useState(1);
  const [reason, setReason] = useState<"walk_in" | "agency" | "maintenance">("walk_in");
  const [note, setNote] = useState("");

  async function addBlock(e: React.FormEvent) {
    e.preventDefault();
    try {
      await operatorService.blockSeat(tripId, { seatNo, reason, note });
      toast.success("Seat blocked");
      setNote("");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not block seat");
    }
  }

  async function removeBlock(no: number) {
    try {
      await operatorService.unblockSeat(tripId, no);
      toast.success("Seat unblocked");
      onChanged();
    } catch {
      toast.error("Could not unblock seat");
    }
  }

  return (
    <div className="mt-4 rounded-xl border bg-background p-4 text-sm">
      <p className="font-bold">Dynamic Seat Blocks (Walk-in / Agency / Maintenance)</p>
      <form onSubmit={addBlock} className="mt-2 flex flex-wrap gap-2">
        <select
          value={seatNo}
          onChange={(e) => setSeatNo(Number(e.target.value))}
          className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
        >
          {Array.from({ length: seatsTotal }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {formatSeatCode(n, seatConfig)} (#{n})
            </option>
          ))}
        </select>
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value as "walk_in" | "agency" | "maintenance")}
          className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
        >
          <option value="walk_in">Walk-in</option>
          <option value="agency">Agency hold</option>
          <option value="maintenance">Maintenance</option>
        </select>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional note"
          className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
        />
        <button className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
          Block seat
        </button>
      </form>
      {blocks.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {blocks.map((b) => (
            <span
              key={b.seat_no}
              className="inline-flex items-center gap-2 rounded-full bg-secondary px-3 py-1 text-xs"
            >
              <strong>{b.seat_code}</strong> ({b.reason}
              {b.note ? ` · ${b.note}` : ""})
              <button
                type="button"
                onClick={() => removeBlock(b.seat_no)}
                className="font-bold text-destructive"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function DispatchCommsPanel({ tripId }: { tripId: string }) {
  const [msg, setMsg] = useState("");
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["dispatch-msgs", tripId],
    refetchInterval: 10_000,
    queryFn: () => operatorService.listDispatchMessages(tripId),
  });

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!msg.trim()) return;
    try {
      await operatorService.sendDispatchMessage(tripId, msg.trim());
      setMsg("");
      qc.invalidateQueries({ queryKey: ["dispatch-msgs", tripId] });
    } catch {
      toast.error("Failed to send message");
    }
  }

  return (
    <div className="mt-4 rounded-xl border bg-background p-4 text-sm">
      <p className="font-bold">Dispatcher ↔ Bus Radio Log</p>
      <form onSubmit={send} className="mt-2 flex gap-2">
        <input
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          placeholder="Message driver / conductor…"
          className="flex-1 rounded-lg border bg-card px-3 py-1.5 text-xs"
        />
        <button className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-accent-foreground">
          Send
        </button>
      </form>
      <ul className="mt-3 max-h-40 space-y-1.5 overflow-y-auto text-xs">
        {(q.data ?? []).map((m) => (
          <li key={m.id} className="rounded bg-card px-2.5 py-1.5">
            <strong className="uppercase">{m.sender_role}</strong> ({time(m.created_at)}): {m.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TeamPanel({
  staff,
  onChanged,
}: {
  staff: OperatorStaffMember[];
  onChanged: () => void;
}) {
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"dispatcher" | "driver" | "conductor">("driver");
  const [busy, setBusy] = useState(false);
  const [lastProvisioned, setLastProvisioned] = useState<{
    fullName: string | null;
    role: string;
    phone: string | null;
    email: string | null;
    createdNewUser: boolean;
    temporaryPassword: string | null;
    emailSent: boolean;
    firebasePhoneReady: boolean;
  } | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!phone.trim() && !email.trim()) {
      toast.error("Enter a phone number or email address for the staff member");
      return;
    }
    setBusy(true);
    try {
      const res = await operatorService.addStaff({
        fullName: fullName.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
        role,
      });
      setLastProvisioned(res);
      toast.success(
        res.createdNewUser
          ? `Added ${res.fullName || role} with 5-digit temporary PIN`
          : `Added ${res.fullName || role} to your team`,
      );
      setFullName("");
      setPhone("");
      setEmail("");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add staff member");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 space-y-6">
      <form onSubmit={add} className="rounded-2xl border bg-card p-5 space-y-3 max-w-2xl">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Users className="size-5" /> Add team member (Owner only)
        </h2>
        <p className="text-xs text-muted-foreground">
          Add drivers, conductors, or dispatchers directly using their phone number (Firebase Phone
          OTP ready) and/or email (Brevo welcome email). New staff accounts receive a 5-digit
          temporary PIN so they can sign into the Crew App right away and update their credentials
          in Profile.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Full name (e.g. John Banda)"
            className="input"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as "dispatcher" | "driver" | "conductor")}
            className="input"
          >
            <option value="driver">Driver</option>
            <option value="conductor">Conductor</option>
            <option value="dispatcher">Dispatcher</option>
          </select>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone number (e.g. 0766738617)"
            className="input"
          />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address (optional if phone set)"
            className="input"
          />
        </div>
        <button
          disabled={busy}
          className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-60"
        >
          {busy ? "Adding…" : "Add staff & generate PIN"}
        </button>

        {lastProvisioned && (
          <div className="mt-3 rounded-xl border border-emerald-500/40 bg-emerald-50/70 p-4 text-xs space-y-1.5">
            <p className="font-bold text-emerald-950">
              {lastProvisioned.fullName || "Staff member"} ({lastProvisioned.role.toUpperCase()}) added to team
            </p>
            {lastProvisioned.temporaryPassword ? (
              <div className="flex flex-wrap items-center gap-2">
                <span>5-digit temporary PIN:</span>
                <code className="rounded bg-white px-2.5 py-1 text-sm font-bold tracking-widest text-primary border">
                  {lastProvisioned.temporaryPassword}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(lastProvisioned.temporaryPassword ?? "");
                    toast.success("Temporary PIN copied");
                  }}
                  className="rounded border bg-white px-2 py-0.5 font-semibold text-primary"
                >
                  Copy
                </button>
              </div>
            ) : (
              <p className="text-muted-foreground">
                Existing account linked — they can sign in with their current password, Phone OTP, or Email OTP.
              </p>
            )}
            <p className="text-emerald-900">
              {lastProvisioned.emailSent
                ? `Welcome email + credentials sent via Brevo to ${lastProvisioned.email}.`
                : lastProvisioned.email
                  ? `Email (${lastProvisioned.email}) linked — configure Brevo API keys to auto-send welcome emails.`
                  : "No email entered; share the 5-digit PIN or have them use Phone OTP."}
              {lastProvisioned.phone
                ? ` Phone (${lastProvisioned.phone}) is ${lastProvisioned.firebasePhoneReady ? "ready for Firebase Phone OTP sign-in." : "enabled for 5-digit PIN sign-in."}`
                : ""}
            </p>
          </div>
        )}
      </form>

      <div className="space-y-2">
        {staff.map((m) => (
          <div
            key={m.user_id}
            className="flex items-center justify-between rounded-xl border bg-card p-4 text-sm"
          >
            <div>
              <p className="font-semibold">
                {m.full_name || m.phone || m.email}{" "}
                <span className="rounded-full bg-secondary px-2 py-0.5 text-xs uppercase">
                  {m.role}
                </span>
              </p>
              <p className="text-xs text-muted-foreground">
                {[m.phone, m.email].filter(Boolean).join(" · ")}
              </p>
            </div>
            {m.role !== "owner" && (
              <button
                type="button"
                onClick={async () => {
                  await operatorService.removeStaff(m.user_id);
                  toast.success("Removed");
                  onChanged();
                }}
                className="text-xs font-semibold text-destructive underline"
              >
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ScheduleTemplatesPanel({
  drivers,
  conductors,
  onGenerated,
}: {
  drivers: OperatorStaffMember[];
  conductors: OperatorStaffMember[];
  onGenerated: () => void;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["op-templates"],
    queryFn: () => operatorService.listTemplates(),
  });
  const [origin, setOrigin] = useState("Lusaka");
  const [destination, setDestination] = useState("Kitwe");
  const [departTimeLocal, setDepartTimeLocal] = useState("07:00");
  const [durationMinutes, setDurationMinutes] = useState(300);
  const [price, setPrice] = useState(350);
  const [seatsTotal, setSeatsTotal] = useState(60);
  const [busType, setBusType] = useState("Standard");
  const [busName, setBusName] = useState("");
  const [distanceKm, setDistanceKm] = useState("");
  const [driverUserId, setDriverUserId] = useState(drivers[0]?.user_id ?? "");
  const [conductorUserId, setConductorUserId] = useState("");
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6, 7]);
  const [startDate, setStartDate] = useState(
    new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" }),
  );

  async function saveTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!driverUserId) {
      toast.error("Assign a driver from Team before saving a schedule template");
      return;
    }
    try {
      await operatorService.createTemplate({
        origin,
        destination,
        departTimeLocal,
        durationMinutes,
        price,
        seatsTotal,
        busType,
        busName: busName.trim() || null,
        distanceKm: distanceKm ? Number(distanceKm) : null,
        driverUserId,
        conductorUserId: conductorUserId || null,
        isPermanent: true,
        stops: [],
        daysOfWeek: days,
      });
      toast.success("Permanent schedule template saved");
      qc.invalidateQueries({ queryKey: ["op-templates"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save template");
    }
  }

  return (
    <div className="mt-6 space-y-6">
      <form onSubmit={saveTemplate} className="grid gap-3 rounded-2xl border bg-card p-5 sm:grid-cols-3">
        <h2 className="text-lg font-semibold sm:col-span-3">New permanent weekly schedule</h2>
        <input value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="Origin" className="input" required />
        <input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Destination" className="input" required />
        <input type="time" value={departTimeLocal} onChange={(e) => setDepartTimeLocal(e.target.value)} className="input" required />
        <input type="number" min={15} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} placeholder="Duration (min)" className="input" required />
        <input type="number" min={1} value={price} onChange={(e) => setPrice(Number(e.target.value))} placeholder="Base price (K)" className="input" required />
        <select value={busType} onChange={(e) => setBusType(e.target.value)} className="input">
          {BUS_TYPES.map((b) => <option key={b}>{b}</option>)}
        </select>
        <input value={busName} onChange={(e) => setBusName(e.target.value)} placeholder="Bus name / plate (optional)" className="input" />
        <input type="number" min={1} max={100} value={seatsTotal} onChange={(e) => setSeatsTotal(Number(e.target.value))} placeholder="Seats" className="input" required />
        <input type="number" min={1} value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} placeholder="Distance km (optional)" className="input" />
        <select
          required
          value={driverUserId}
          onChange={(e) => setDriverUserId(e.target.value)}
          className="input"
        >
          <option value="">Select driver (required)</option>
          {drivers.map((d) => (
            <option key={d.user_id} value={d.user_id}>
              Driver: {d.full_name || d.phone || d.email}
            </option>
          ))}
        </select>
        <select
          value={conductorUserId}
          onChange={(e) => setConductorUserId(e.target.value)}
          className="input"
        >
          <option value="">Conductor (optional)</option>
          {conductors.map((c) => (
            <option key={c.user_id} value={c.user_id}>
              Conductor: {c.full_name || c.phone || c.email}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap items-center gap-1.5 sm:col-span-3">
          {[["M",1],["T",2],["W",3],["T",4],["F",5],["S",6],["S",7]].map(([lbl, d]) => {
            const num = Number(d);
            const active = days.includes(num);
            return (
              <button
                key={num}
                type="button"
                onClick={() => setDays(active ? days.filter((x) => x !== num) : [...days, num])}
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                }`}
              >
                {lbl}
              </button>
            );
          })}
        </div>
        <button className="rounded-xl bg-accent py-2.5 text-sm font-bold text-accent-foreground sm:col-span-3">
          Save permanent schedule
        </button>
      </form>

      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm">
          <span>Generate starting:</span>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="input w-44" />
        </div>
        {(q.data ?? []).map((tpl) => (
          <div key={tpl.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm">
            <div>
              <p className="font-semibold">
                {tpl.origin} → {tpl.destination} · {tpl.depart_time_local} ({tpl.duration_minutes} min)
              </p>
              <p className="text-xs text-muted-foreground">
                {kwacha(tpl.price)} · {tpl.bus_type} · {tpl.seats_total} seats
                {tpl.driver_name ? ` · Driver: ${tpl.driver_name}` : ""}
                {tpl.conductor_name ? ` · Conductor: ${tpl.conductor_name}` : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await operatorService.generateFromTemplate(tpl.id, {
                  startDate,
                  daysAhead: 14,
                });
                toast.success(`Generated ${res.createdCount} trip(s) for the next 14 days.`);
                onGenerated();
              }}
              className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
            >
              Generate next 14 days
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReconciliationPanel() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const q = useQuery({
    queryKey: ["op-reconciliation", from, to],
    queryFn: () => operatorService.getReconciliation(from || undefined, to || undefined),
  });

  const s = q.data?.summary;

  return (
    <div className="mt-6 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-2 text-xs">
          <label className="flex flex-col gap-1">
            From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="input" />
          </label>
          <label className="flex flex-col gap-1">
            To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="input" />
          </label>
        </div>
        <a
          href={`/api/v1/operator/reconciliation/csv${from || to ? `?from=${from}&to=${to}` : ""}`}
          className="inline-flex items-center gap-2 rounded-xl border bg-card px-4 py-2 text-sm font-semibold"
        >
          <Download className="size-4" /> Export CSV ledger
        </a>
      </div>

      {s && (
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat k="Mobile Money confirmed" v={kwacha(s.mobileMoneyConfirmed)} />
          <Stat k="Cash at boarding" v={kwacha(s.cashCollected)} />
          <Stat k={`Platform fee (${s.platformFeePct}%)`} v={kwacha(s.platformCommission)} />
          <Stat k="Net Mobile Money payout" v={kwacha(s.netOperatorPayout)} />
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-left text-xs">
          <thead className="border-b bg-secondary uppercase text-muted-foreground">
            <tr>
              <th className="p-3">Ref</th>
              <th className="p-3">Passenger</th>
              <th className="p-3">Route</th>
              <th className="p-3">Method</th>
              <th className="p-3">Status</th>
              <th className="p-3">Amount</th>
            </tr>
          </thead>
          <tbody>
            {(q.data?.entries ?? []).map((e) => (
              <tr key={e.booking_id} className="border-t">
                <td className="p-3 font-semibold">{e.ticket_code}</td>
                <td className="p-3">{e.passenger_name}</td>
                <td className="p-3">
                  {e.origin} → {e.destination}
                </td>
                <td className="p-3">{paymentLabel(e.payment_method)}</td>
                <td className="p-3">{e.payment_status} / {e.status}</td>
                <td className="p-3 font-semibold">{kwacha(e.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Stop = { kind: "pickup" | "dropoff"; name: string; time: string };

const WEEKDAYS = [
  { n: 1, short: "Mon" },
  { n: 2, short: "Tue" },
  { n: 3, short: "Wed" },
  { n: 4, short: "Thu" },
  { n: 5, short: "Fri" },
  { n: 6, short: "Sat" },
  { n: 7, short: "Sun" },
] as const;

function NewTrip({
  operatorId,
  role,
  drivers,
  conductors,
  onGoToTeam,
  onDone,
}: {
  operatorId: string;
  role: "owner" | "dispatcher";
  drivers: OperatorStaffMember[];
  conductors: OperatorStaffMember[];
  onGoToTeam: () => void;
  onDone: (message?: string) => void;
}) {
  const [serviceMode, setServiceMode] = useState<"direct_express" | "enroute_segmented">("direct_express");
  const [scheduleMode, setScheduleMode] = useState<"once" | "permanent">("once");
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1]);
  const [departDatetime, setDepartDatetime] = useState<string>("");
  const [etaDatetime, setEtaDatetime] = useState<string>("");
  const [departTimeLocal, setDepartTimeLocal] = useState<string>("06:00");
  const [etaTimeLocal, setEtaTimeLocal] = useState<string>("12:00");
  const [stop0Manual, setStop0Manual] = useState(false);
  const [stop1Manual, setStop1Manual] = useState(false);

  const [masterPriceInput, setMasterPriceInput] = useState<string>("");
  const [originInput, setOriginInput] = useState<string>("");
  const [destinationInput, setDestinationInput] = useState<string>("");
  const [intermediateStops, setIntermediateStops] = useState<
    { name: string; time: string; allowPickup: boolean; allowDropoff: boolean }[]
  >([]);
  const [segmentPrices, setSegmentPrices] = useState<string[]>([""]);
  const [stops, setStops] = useState<Stop[]>([
    { kind: "pickup", name: "", time: "" },
    { kind: "dropoff", name: "", time: "" },
  ]);
  const [leftCols, setLeftCols] = useState(2);
  const [rightCols, setRightCols] = useState(2);
  const [tiers, setTiers] = useState<SeatTierConfig[]>([
    { id: "luxury", name: "Luxury", price: null, rows: ["A", "B"] },
    { id: "economy", name: "Economy", price: null, rows: [] },
  ]);
  const [amenities, setAmenities] = useState<string[]>(["AC", "USB Charging"]);
  const [driverUserId, setDriverUserId] = useState(drivers[0]?.user_id ?? "");
  const [conductorUserId, setConductorUserId] = useState("");
  const [busy, setBusy] = useState(false);

  const resolvedDriverId = driverUserId || drivers[0]?.user_id || "";
  const stop0Value = stop0Manual
    ? (stops[0]?.time ?? "")
    : scheduleMode === "permanent"
      ? departTimeLocal
      : departDatetime;
  const stop1Value = stop1Manual
    ? (stops[1]?.time ?? "")
    : scheduleMode === "permanent"
      ? etaTimeLocal
      : etaDatetime;

  const safeLeft = Math.min(4, Math.max(1, Number.isFinite(leftCols) ? leftCols : 2));
  const safeRight = Math.min(4, Math.max(1, Number.isFinite(rightCols) ? rightCols : 2));

  const enrouteOrderedNames = [
    originInput.trim() || "Origin",
    ...intermediateStops.map((s, idx) => s.name.trim() || `Intermediate Stop ${idx + 1}`),
    destinationInput.trim() || "Destination",
  ];
  const expectedSegments = Math.max(1, enrouteOrderedNames.length - 1);
  const masterNgwee = Math.round((Number(masterPriceInput) || 0) * 100);
  const segNgweeList = Array.from({ length: expectedSegments }, (_, idx) =>
    Math.round((Number(segmentPrices[idx] ?? 0) || 0) * 100),
  );
  const segSumNgwee = segNgweeList.reduce((acc, x) => acc + x, 0);
  const allSegsPositive = segNgweeList.every((x) => x > 0);
  const segReconciles =
    serviceMode === "direct_express" ||
    (masterNgwee > 0 && allSegsPositive && segSumNgwee === masterNgwee);

  function autoSplitSegmentsEvenly() {
    if (masterNgwee <= 0) {
      toast.error("Enter a valid master full-route price first");
      return;
    }
    const base = Math.floor(masterNgwee / expectedSegments);
    const rem = masterNgwee - base * expectedSegments;
    const next = Array.from({ length: expectedSegments }, (_, i) =>
      ((i === expectedSegments - 1 ? base + rem : base) / 100).toFixed(2),
    );
    setSegmentPrices(next);
  }

  return (
    <form
      className="mt-6 grid gap-3 rounded-2xl bg-card p-6 shadow-sm md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!resolvedDriverId) {
          toast.error("Assign a driver from your Team before creating a trip.");
          return;
        }
        const f = new FormData(e.currentTarget);
        let depart: string | undefined;
        let eta: string | undefined;
        if (scheduleMode === "once") {
          try {
            depart = lusakaToIso(departDatetime);
            eta = lusakaToIso(etaDatetime);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Invalid departure/ETA date");
            return;
          }
          if (eta <= depart) {
            toast.error("ETA must be after departure");
            return;
          }
        } else {
          if (!departTimeLocal || !etaTimeLocal) {
            toast.error("Set departure and arrival times for your permanent weekly route");
            return;
          }
          if (daysOfWeek.length === 0) {
            toast.error("Select at least one weekday for a permanent route");
            return;
          }
        }

        if (serviceMode === "enroute_segmented" && intermediateStops.some((s) => !s.name.trim())) {
          toast.error("Enter a terminal/stop name for every intermediate stop");
          return;
        }
        if (serviceMode === "enroute_segmented" && !segReconciles) {
          toast.error(
            `Consecutive segment fares (K${(segSumNgwee / 100).toFixed(2)}) must equal the full-route master fare (K${(masterNgwee / 100).toFixed(2)})`,
          );
          return;
        }

        setBusy(true);
        try {
          const originVal = String(f.get("origin")).trim();
          const destVal = String(f.get("destination")).trim();

          const toStopTiming = (val: string) => {
            if (!val) return {};
            if (scheduleMode === "permanent") {
              return { stopTimeLocal: val.slice(0, 5), stopTime: null };
            }
            return { stopTime: lusakaToIso(val), stopTimeLocal: null };
          };

          const builtStops =
            serviceMode === "enroute_segmented"
              ? [
                  {
                    stopSequence: 1,
                    kind: "pickup" as const,
                    name: stops[0]?.name.trim() || `${originVal} Main Terminal`,
                    ...(stop0Value ? toStopTiming(stop0Value) : { stopTime: depart ?? null }),
                    allowPickup: true,
                    allowDropoff: false,
                  },
                  ...intermediateStops.map((s, idx) => ({
                    stopSequence: idx + 2,
                    kind: "pickup" as const,
                    name: s.name.trim(),
                    ...(s.time ? toStopTiming(s.time) : { stopTime: null }),
                    allowPickup: s.allowPickup,
                    allowDropoff: s.allowDropoff,
                  })),
                  {
                    stopSequence: intermediateStops.length + 2,
                    kind: "dropoff" as const,
                    name: stops[1]?.name.trim() || `${destVal} Main Terminal`,
                    ...(stop1Value ? toStopTiming(stop1Value) : { stopTime: eta ?? null }),
                    allowPickup: false,
                    allowDropoff: true,
                  },
                ]
              : [
                  {
                    stopSequence: 1,
                    kind: "pickup" as const,
                    name: stops[0]?.name.trim() || `${originVal} Main Terminal`,
                    ...(stop0Value ? toStopTiming(stop0Value) : { stopTime: depart ?? null }),
                    allowPickup: true,
                    allowDropoff: false,
                  },
                  {
                    stopSequence: 2,
                    kind: "dropoff" as const,
                    name: stops[1]?.name.trim() || `${destVal} Main Terminal`,
                    ...(stop1Value ? toStopTiming(stop1Value) : { stopTime: eta ?? null }),
                    allowPickup: false,
                    allowDropoff: true,
                  },
                ];

          const builtSegmentFares =
            serviceMode === "enroute_segmented"
              ? Array.from({ length: expectedSegments }, (_, idx) => ({
                  fromStopSequence: idx + 1,
                  toStopSequence: idx + 2,
                  amountZmw: Number(segmentPrices[idx]),
                }))
              : undefined;

          const cleanTiers = tiers
            .filter((t) => t.name.trim())
            .map((t, i) => ({
              id: t.id.trim() || `tier-${i + 1}`,
              name: t.name.trim(),
              price: t.price !== null && Number.isFinite(t.price) && t.price > 0 ? Number(t.price) : null,
              rows: t.rows.map((r) => r.trim().toUpperCase()).filter((r) => r.length > 0 && r.length <= 4),
            }));
          const rawDist = String(f.get("distance_km") ?? "").trim();
          const distanceKm = rawDist && Number(rawDist) > 0 ? Number(rawDist) : null;

          const created = await operatorService.createTrip({
            operatorId,
            serviceMode,
            origin: originVal,
            destination: destVal,
            ...(scheduleMode === "once"
              ? { departAt: depart!, etaAt: eta! }
              : { departTimeLocal, etaTimeLocal }),
            price: Number(f.get("price")),
            seatsTotal: Number(f.get("seats")),
            busType: String(f.get("bus_type")),
            busName: String(f.get("bus_name") ?? "").trim() || null,
            distanceKm,
            seatLayout: `${safeLeft}x${safeRight}`,
            seatConfig: {
              leftCols: safeLeft,
              rightCols: safeRight,
              tiers: cleanTiers,
            },
            amenities,
            driverUserId: resolvedDriverId,
            conductorUserId: conductorUserId || null,
            scheduleMode,
            ...(scheduleMode === "permanent" ? { daysOfWeek, horizonDays: 30 } : {}),
            stops: builtStops,
            ...(builtSegmentFares ? { segmentFares: builtSegmentFares } : {}),
          });
          onDone(
            scheduleMode === "permanent"
              ? `Permanent weekly ${serviceMode === "enroute_segmented" ? "enroute " : "express "}route saved (${created.createdCount} upcoming departures created)`
              : `${serviceMode === "enroute_segmented" ? "Enroute segmented trip" : "Direct express trip"} created`,
          );
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Couldn't create trip");
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-xl font-semibold md:col-span-2">New trip</h2>

      {/* Operator Service Mode Selection: Direct Express vs Enroute Segmented */}
      <div className="space-y-2 rounded-xl border bg-background p-4 md:col-span-2">
        <p className="text-sm font-bold">Bus service mode</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setServiceMode("direct_express")}
            className={`rounded-xl border p-3 text-left transition ${
              serviceMode === "direct_express"
                ? "border-primary bg-primary/10 text-primary"
                : "bg-card text-muted-foreground"
            }`}
          >
            <p className="text-sm font-bold">Direct Express (Point-to-Point)</p>
            <p className="mt-0.5 text-xs">
              Zero intermediate stops. Origin to destination express service with single full-route fare.
            </p>
          </button>
          <button
            type="button"
            onClick={() => {
              setServiceMode("enroute_segmented");
              if (intermediateStops.length === 0) {
                setIntermediateStops([
                  { name: "", time: "", allowPickup: true, allowDropoff: true },
                ]);
                setSegmentPrices(["", ""]);
              }
            }}
            className={`rounded-xl border p-3 text-left transition ${
              serviceMode === "enroute_segmented"
                ? "border-primary bg-primary/10 text-primary"
                : "bg-card text-muted-foreground"
            }`}
          >
            <p className="text-sm font-bold">Enroute Bus (Segmented Stops)</p>
            <p className="mt-0.5 text-xs">
              Ordered intermediate stops, segment pricing reconciled to master fare, seat reuse across legs, and boarding + disembark QR scans.
            </p>
          </button>
        </div>
      </div>

      {/* Schedule Mode: One-off vs Permanent Fixed Route */}
      <div className="space-y-3 rounded-xl border bg-background p-4 md:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold">Route schedule frequency</p>
          <div className="flex gap-2 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setScheduleMode("once");
                setStop0Manual(false);
                setStop1Manual(false);
              }}
              className={`rounded-full px-3 py-1.5 ${
                scheduleMode === "once" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
            >
              One-off departure
            </button>
            <button
              type="button"
              onClick={() => {
                setScheduleMode("permanent");
                setStop0Manual(false);
                setStop1Manual(false);
              }}
              className={`rounded-full px-3 py-1.5 ${
                scheduleMode === "permanent" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
            >
              Permanent fixed weekly route
            </button>
          </div>
        </div>
        {scheduleMode === "permanent" && (
          <div className="space-y-2 text-xs">
            <p className="text-muted-foreground">
              No calendar date required — choose the weekly operating days and departure/arrival times. Travellers selecting any future date will automatically see matching weekday departures.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((w) => {
                const on = daysOfWeek.includes(w.n);
                return (
                  <button
                    key={w.n}
                    type="button"
                    onClick={() =>
                      setDaysOfWeek(on ? daysOfWeek.filter((x) => x !== w.n) : [...daysOfWeek, w.n])
                    }
                    className={`rounded-full px-3 py-1 font-bold ${
                      on ? "bg-accent text-accent-foreground" : "border bg-card text-muted-foreground"
                    }`}
                  >
                    {w.short}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <input
        name="origin"
        required
        value={originInput}
        onChange={(e) => setOriginInput(e.target.value)}
        placeholder="From (e.g. Lusaka)"
        className="input"
      />
      <input
        name="destination"
        required
        value={destinationInput}
        onChange={(e) => setDestinationInput(e.target.value)}
        placeholder="To (e.g. Ndola)"
        className="input"
      />
      {scheduleMode === "once" ? (
        <>
          <label className="text-xs font-bold uppercase text-muted-foreground">
            Departure date &amp; time
            <input
              name="depart"
              type="datetime-local"
              required
              value={departDatetime}
              onChange={(e) => {
                const val = e.target.value;
                setDepartDatetime(val);
                if (val) {
                  const datePart = val.split("T")[0];
                  if (datePart) {
                    const d = new Date(`${datePart}T12:00:00+02:00`).getUTCDay();
                    setDaysOfWeek([d === 0 ? 7 : d]);
                  }
                }
              }}
              className="input mt-1"
            />
          </label>
          <label className="text-xs font-bold uppercase text-muted-foreground">
            ETA (arrival date &amp; time)
            <input
              name="eta"
              type="datetime-local"
              required
              value={etaDatetime}
              onChange={(e) => setEtaDatetime(e.target.value)}
              className="input mt-1"
            />
          </label>
        </>
      ) : (
        <>
          <label className="text-xs font-bold uppercase text-muted-foreground">
            Departure time (every selected weekday)
            <input
              name="depart_time"
              type="time"
              required
              value={departTimeLocal}
              onChange={(e) => setDepartTimeLocal(e.target.value)}
              className="input mt-1"
            />
          </label>
          <label className="text-xs font-bold uppercase text-muted-foreground">
            Estimated arrival time
            <input
              name="eta_time"
              type="time"
              required
              value={etaTimeLocal}
              onChange={(e) => setEtaTimeLocal(e.target.value)}
              className="input mt-1"
            />
          </label>
        </>
      )}
      <input
        name="price"
        type="number"
        min={1}
        step="0.01"
        required
        value={masterPriceInput}
        onChange={(e) => setMasterPriceInput(e.target.value)}
        placeholder="Full-route master price per seat (K)"
        className="input"
      />
      <input
        name="seats"
        type="number"
        min={1}
        max={100}
        defaultValue={48}
        required
        placeholder="Seats"
        className="input"
      />
      <select name="bus_type" className="input">
        {BUS_TYPES.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
      <div className="grid grid-cols-2 gap-2">
        <input name="bus_name" placeholder="Bus name / plate (e.g. ACT2522)" className="input" />
        <input
          name="distance_km"
          type="number"
          min={1}
          max={10000}
          placeholder="Distance (km, optional)"
          className="input"
        />
      </div>

      {/* Crew Assignment (Mandatory Driver + Optional Conductor) */}
      <div className="space-y-2 rounded-xl border bg-background p-4 md:col-span-2">
        <p className="text-sm font-bold">Crew assignment (shown to passengers)</p>
        {drivers.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-50 p-3 text-xs text-amber-900">
            <span>
              A driver from your <strong>Team</strong> is required before creating a trip.
            </span>
            {role === "owner" ? (
              <button
                type="button"
                onClick={onGoToTeam}
                className="rounded-lg bg-primary px-3 py-1.5 font-bold text-primary-foreground"
              >
                Add driver in Team →
              </button>
            ) : (
              <span>Ask your company Owner to add a driver in the Team tab.</span>
            )}
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs font-semibold">
              Assigned driver (required)
              <select
                required
                value={resolvedDriverId}
                onChange={(e) => setDriverUserId(e.target.value)}
                className="input mt-1"
              >
                <option value="">Select driver…</option>
                {drivers.map((d) => (
                  <option key={d.user_id} value={d.user_id}>
                    {d.full_name || d.phone || d.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold">
              Assigned conductor (optional)
              <select
                value={conductorUserId}
                onChange={(e) => setConductorUserId(e.target.value)}
                className="input mt-1"
              >
                <option value="">None (Driver handles QR boarding)</option>
                {conductors.map((c) => (
                  <option key={c.user_id} value={c.user_id}>
                    {c.full_name || c.phone || c.email}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>

      {/* Dynamic Seat Map & Tier Configurator */}
      <div className="space-y-3 rounded-xl border bg-background p-4 md:col-span-2">
        <p className="text-sm font-bold">Seat map layout & custom tiers</p>
        <div className="flex flex-wrap gap-3 text-xs">
          <label className="flex items-center gap-2">
            Left columns
            <input
              type="number"
              min={1}
              max={3}
              value={leftCols}
              onChange={(e) => setLeftCols(Number(e.target.value))}
              className="w-16 rounded border bg-card px-2 py-1"
            />
          </label>
          <label className="flex items-center gap-2">
            Right columns
            <input
              type="number"
              min={1}
              max={3}
              value={rightCols}
              onChange={(e) => setRightCols(Number(e.target.value))}
              className="w-16 rounded border bg-card px-2 py-1"
            />
          </label>
        </div>

        <div className="space-y-2">
          {tiers.map((tier, idx) => (
            <div key={tier.id} className="grid gap-2 sm:grid-cols-[1fr_140px_1fr_auto]">
              <input
                value={tier.name}
                onChange={(e) =>
                  setTiers(tiers.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)))
                }
                placeholder="Tier name (e.g. Luxury, Hospitality)"
                className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
              />
              <input
                type="number"
                min={1}
                value={tier.price ?? ""}
                onChange={(e) =>
                  setTiers(
                    tiers.map((x, j) =>
                      j === idx
                        ? { ...x, price: e.target.value ? Number(e.target.value) : null }
                        : x,
                    ),
                  )
                }
                placeholder="Tier price (K)"
                className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
              />
              <input
                value={tier.rows.join(",")}
                onChange={(e) =>
                  setTiers(
                    tiers.map((x, j) =>
                      j === idx
                        ? {
                            ...x,
                            rows: e.target.value
                              .split(",")
                              .map((r) => r.trim().toUpperCase())
                              .filter(Boolean),
                          }
                        : x,
                    ),
                  )
                }
                placeholder="Rows (e.g. A,B)"
                className="rounded-lg border bg-card px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => setTiers(tiers.filter((_, j) => j !== idx))}
                className="px-2 text-xs text-muted-foreground"
              >
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setTiers([
                ...tiers,
                { id: `tier-${Date.now()}`, name: "", price: null, rows: [] },
              ])
            }
            className="text-xs font-bold text-accent"
          >
            + Add seat tier
          </button>
        </div>
      </div>

      {/* Amenities & Crew Assignment */}
      <div className="space-y-2 md:col-span-2">
        <p className="text-sm font-bold">Onboard amenities</p>
        <div className="flex flex-wrap gap-2 text-xs">
          {AMENITY_OPTIONS.map((a) => {
            const on = amenities.includes(a);
            return (
              <button
                key={a}
                type="button"
                onClick={() =>
                  setAmenities(on ? amenities.filter((x) => x !== a) : [...amenities, a])
                }
                className={`rounded-full border px-3 py-1 font-semibold ${
                  on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"
                }`}
              >
                {a}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-3 rounded-xl border bg-background p-4 md:col-span-2">
        <p className="text-sm font-bold">
          {serviceMode === "enroute_segmented"
            ? "Terminal endpoints, intermediate stops & segment fares"
            : "Origin & destination terminal points (Direct Express — no intermediate stops)"}
        </p>

        {serviceMode === "direct_express" ? (
          <>
            {[0, 1].map((i) => (
              <div key={i} className="grid grid-cols-[120px_1fr_200px] gap-2">
                <span className="flex items-center rounded-lg bg-muted px-3 text-xs font-semibold">
                  {i === 0 ? "1. Pick-up" : "2. Drop-off"}
                </span>
                <input
                  value={stops[i]?.name ?? ""}
                  onChange={(e) =>
                    setStops(stops.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                  }
                  placeholder={i === 0 ? "Origin terminal (e.g. Intercity Lusaka)" : "Destination terminal"}
                  className="input"
                />
                <input
                  type={scheduleMode === "permanent" ? "time" : "datetime-local"}
                  value={i === 0 ? stop0Value : stop1Value}
                  onChange={(e) => {
                    if (i === 0) setStop0Manual(true);
                    else setStop1Manual(true);
                    setStops(stops.map((x, j) => (j === i ? { ...x, time: e.target.value } : x)));
                  }}
                  className="input"
                />
              </div>
            ))}
          </>
        ) : (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-[120px_1fr_200px]">
              <span className="flex items-center rounded-lg bg-muted px-3 text-xs font-semibold">
                1. Origin
              </span>
              <input
                value={stops[0]?.name ?? ""}
                onChange={(e) =>
                  setStops(stops.map((x, j) => (j === 0 ? { ...x, name: e.target.value } : x)))
                }
                placeholder={`${originInput || "Origin"} terminal`}
                className="input"
              />
              <input
                type={scheduleMode === "permanent" ? "time" : "datetime-local"}
                value={stop0Value}
                onChange={(e) => {
                  setStop0Manual(true);
                  setStops(stops.map((x, j) => (j === 0 ? { ...x, time: e.target.value } : x)));
                }}
                className="input"
              />
            </div>

            {intermediateStops.map((s, idx) => (
              <div key={idx} className="grid gap-2 rounded-lg border bg-card p-2.5 sm:grid-cols-[95px_1fr_170px_auto]">
                <span className="flex items-center text-xs font-bold text-primary">
                  #{idx + 2} Stop
                </span>
                <input
                  value={s.name}
                  onChange={(e) =>
                    setIntermediateStops(
                      intermediateStops.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)),
                    )
                  }
                  placeholder="Intermediate town/terminal (e.g. Kabwe)"
                  className="input"
                />
                <input
                  type={scheduleMode === "permanent" ? "time" : "datetime-local"}
                  value={s.time}
                  onChange={(e) =>
                    setIntermediateStops(
                      intermediateStops.map((x, j) => (j === idx ? { ...x, time: e.target.value } : x)),
                    )
                  }
                  className="input"
                />
                <div className="flex items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={s.allowPickup}
                      onChange={(e) =>
                        setIntermediateStops(
                          intermediateStops.map((x, j) =>
                            j === idx ? { ...x, allowPickup: e.target.checked } : x,
                          ),
                        )
                      }
                    />{" "}
                    Board
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={s.allowDropoff}
                      onChange={(e) =>
                        setIntermediateStops(
                          intermediateStops.map((x, j) =>
                            j === idx ? { ...x, allowDropoff: e.target.checked } : x,
                          ),
                        )
                      }
                    />{" "}
                    Drop
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const nextStops = intermediateStops.filter((_, j) => j !== idx);
                      setIntermediateStops(nextStops);
                      setSegmentPrices(Array(Math.max(1, nextStops.length + 1)).fill(""));
                    }}
                    className="px-1.5 font-bold text-destructive"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={() => {
                const next = [
                  ...intermediateStops,
                  { name: "", time: "", allowPickup: true, allowDropoff: true },
                ];
                setIntermediateStops(next);
                setSegmentPrices(Array(next.length + 1).fill(""));
              }}
              className="text-xs font-bold text-accent"
            >
              + Add intermediate stop
            </button>

            <div className="grid gap-2 sm:grid-cols-[120px_1fr_200px]">
              <span className="flex items-center rounded-lg bg-muted px-3 text-xs font-semibold">
                {intermediateStops.length + 2}. Destination
              </span>
              <input
                value={stops[1]?.name ?? ""}
                onChange={(e) =>
                  setStops(stops.map((x, j) => (j === 1 ? { ...x, name: e.target.value } : x)))
                }
                placeholder={`${destinationInput || "Destination"} terminal`}
                className="input"
              />
              <input
                type={scheduleMode === "permanent" ? "time" : "datetime-local"}
                value={stop1Value}
                onChange={(e) => {
                  setStop1Manual(true);
                  setStops(stops.map((x, j) => (j === 1 ? { ...x, time: e.target.value } : x)));
                }}
                className="input"
              />
            </div>

            <div className="mt-3 space-y-2 rounded-lg border bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase text-muted-foreground">
                  Consecutive Segment Fares (Must equal master fare K{(masterNgwee / 100).toFixed(2)})
                </p>
                <button
                  type="button"
                  onClick={autoSplitSegmentsEvenly}
                  className="rounded-lg border px-2.5 py-1 text-xs font-semibold hover:bg-muted"
                >
                  Auto-split master fare evenly
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {Array.from({ length: expectedSegments }, (_, idx) => (
                  <label key={idx} className="text-xs font-semibold">
                    {idx + 1}. {enrouteOrderedNames[idx]} → {enrouteOrderedNames[idx + 1]} (K)
                    <input
                      type="number"
                      min={0.01}
                      step="0.01"
                      required
                      value={segmentPrices[idx] ?? ""}
                      onChange={(e) =>
                        setSegmentPrices(
                          Array.from({ length: expectedSegments }, (__, j) =>
                            j === idx ? e.target.value : (segmentPrices[j] ?? ""),
                          ),
                        )
                      }
                      placeholder="Segment fare (K)"
                      className="input mt-1"
                    />
                  </label>
                ))}
              </div>
              <p
                className={`text-xs font-bold ${
                  segReconciles ? "text-emerald-700" : "text-destructive"
                }`}
              >
                Segment sum: K{(segSumNgwee / 100).toFixed(2)} / Master: K{(masterNgwee / 100).toFixed(2)}{" "}
                {segReconciles ? "✓ Reconciled" : "(Mismatch — adjust segments or master fare)"}
              </p>
            </div>
          </div>
        )}
      </div>

      <button
        disabled={busy || drivers.length === 0}
        className="rounded-xl bg-accent py-3 font-bold text-accent-foreground disabled:opacity-60 md:col-span-2"
      >
        {busy ? "Saving…" : scheduleMode === "permanent" ? "Create permanent weekly route" : "Create trip"}
      </button>
    </form>
  );
}
