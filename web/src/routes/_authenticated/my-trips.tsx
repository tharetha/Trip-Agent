import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  Ticket,
  BusFront,
  ArrowRight,
  MapPin,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Navigation,
  ScanLine,
  Star,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";
import { bookingsService } from "@/services/bookings.service";
import { operatorService } from "@/services/operator.service";
import { tripGroup, type TripGroup } from "@/lib/customer-trips";
import { day, time, kwacha, liveLabel } from "@/lib/bus";

const options = (page: number) =>
  queryOptions({
    queryKey: ["my-trips", page],
    queryFn: () => bookingsService.getMyTrips(page),
    staleTime: 15000,
  });

export const Route = createFileRoute("/_authenticated/my-trips")({
  head: () => ({
    meta: [
      { title: "My Trips — Trip Agent" },
      { name: "description", content: "Your private bus bookings, digital tickets and travel updates." },
      { property: "og:title", content: "My Trips — Trip Agent" },
      { property: "og:description", content: "Your tickets and upcoming journeys in one place." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(options(0)),
  component: MyTrips,
});

function MyTrips() {
  const { user } = useSession();
  const isOperatorPortal = user?.operatorRole === "owner";
  const isCrewRole =
    user?.operatorRole === "dispatcher" ||
    user?.operatorRole === "driver" ||
    user?.operatorRole === "conductor";
  if (isCrewRole) {
    return (
      <main className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold">Crew App Account ({user?.operatorRole})</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Dispatcher, Driver, and Conductor accounts are restricted to the{" "}
          <strong>Trip Agent Crew App</strong>.
        </p>
      </main>
    );
  }
  if (isOperatorPortal) {
    return <OperatorActiveRoutesView />;
  }
  return <TravellerMyTrips />;
}

function OperatorActiveRoutesView() {
  const q = useQuery({
    queryKey: ["op-active-routes"],
    refetchInterval: 20_000,
    queryFn: () => operatorService.getDashboard(0),
  });

  const trips = (q.data?.trips ?? []).filter((t) => t.status === "scheduled");
  const bookings = q.data?.bookings ?? [];

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-accent">OPERATOR ROUTES</p>
          <h1 className="mt-2 text-4xl font-semibold">Active &amp; Scheduled Trips</h1>
          <p className="mt-2 text-muted-foreground">
            Live departures, assigned crew, seat occupancy, and dispatch tracking across your active routes.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link to="/verify">
              <ScanLine className="size-4" /> Verify QR
            </Link>
          </Button>
          <Button asChild>
            <Link to="/operator">
              <BusFront className="size-4" /> Open full console
            </Link>
          </Button>
        </div>
      </div>

      <div className="mt-8 space-y-4">
        {q.isLoading && <p className="text-muted-foreground">Loading active operator routes…</p>}
        {!q.isLoading && trips.length === 0 && (
          <div className="rounded-2xl border bg-card p-8 text-center text-muted-foreground">
            No scheduled or active routes yet. Create a new trip in the Operator Console.
          </div>
        )}
        {trips.map((t) => {
          const tripBookings = bookings.filter((b) => b.trip_id === t.id && b.status !== "cancelled");
          const bookedSeats = tripBookings.reduce((s, b) => s + b.seats, 0);
          return (
            <article key={t.id} className="rounded-2xl border bg-card p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase text-primary">
                    {t.bus_name || t.bus_type} · {t.bus_type}
                    {t.schedule_template_id ? " · Permanent Weekly Route" : ""}
                  </p>
                  <h2 className="mt-1 text-2xl font-semibold">
                    {t.origin} → {t.destination}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {day(t.depart_at)} · {time(t.depart_at)} → {time(t.eta_at)}
                    {t.distance_km ? ` · ${t.distance_km} km` : ""}
                  </p>
                </div>
                <span className="rounded-full bg-secondary px-3 py-1 text-xs font-bold uppercase">
                  {liveLabel(t.live_status)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs text-muted-foreground">
                <div className="flex flex-wrap gap-4">
                  <span className="inline-flex items-center gap-1">
                    <UserCheck className="size-3.5 text-primary" />
                    Driver: <strong>{t.driver_name || "Unassigned"}</strong>
                  </span>
                  {t.conductor_name && (
                    <span>Conductor: <strong>{t.conductor_name}</strong></span>
                  )}
                  <span>
                    Occupancy: <strong>{bookedSeats} / {t.seats_total} seats</strong>
                  </span>
                  {t.gps_updated_at && (
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      <Navigation className="size-3" /> Live GPS {time(t.gps_updated_at)}
                    </span>
                  )}
                </div>
                <Link to="/operator" className="font-bold text-primary underline">
                  Manage dispatch →
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}

function TravellerMyTrips() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<TripGroup>("upcoming");
  const [page, setPage] = useState(0);
  const { data: bookings } = useSuspenseQuery(options(page));

  const group = (b: (typeof bookings)[number]) =>
    tripGroup(
      b.status,
      b.trips.status,
      new Date(new Date(b.trips.eta_at).getTime() + b.trips.delay_minutes * 60000).toISOString(),
      b.trips.live_status,
    );
  const list = bookings.filter((b) => group(b) === tab);

  async function submitRating(bookingId: string, rating: number, comment: string) {
    try {
      await bookingsService.rateBooking(bookingId, { rating, comment });
      toast.success("Thanks for rating your journey!");
      qc.invalidateQueries({ queryKey: ["my-trips"] });
    } catch {
      toast.error("Could not submit rating. Try again.");
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-accent">YOUR JOURNEYS</p>
          <h1 className="mt-2 text-4xl font-semibold">My Trips</h1>
          <p className="mt-2 text-muted-foreground">
            Your next departure. Your memories. Every ticket (saved for offline access).
          </p>
        </div>
        <Button asChild variant="outline">
          <Link to="/">
            <BusFront /> Book a bus
          </Link>
        </Button>
      </div>

      <div
        role="tablist"
        aria-label="Trip categories"
        className="mt-8 flex gap-1 overflow-x-auto border-b pb-3"
      >
        {(["upcoming", "completed", "cancelled"] as const).map((k) => (
          <Button
            key={k}
            role="tab"
            aria-selected={tab === k}
            variant={tab === k ? "default" : "ghost"}
            onClick={() => setTab(k)}
            className="capitalize"
          >
            {k} <span className="opacity-70">{bookings.filter((b) => group(b) === k).length}</span>
          </Button>
        ))}
      </div>

      <div className="mt-6 space-y-4">
        {list.length === 0 ? (
          <div className="py-16 text-center">
            <Ticket className="mx-auto size-12 text-muted-foreground" />
            <h2 className="mt-4 text-2xl">No {tab} trips on this page</h2>
            <p className="mt-2 text-muted-foreground">Your bookings will appear here.</p>
            <Button asChild className="mt-6">
              <Link to="/">
                Find your next journey <ArrowRight />
              </Link>
            </Button>
          </div>
        ) : (
          list.map((b) => {
            const isCancelled = b.status === "cancelled" || b.trips.status === "cancelled";
            return (
            <article
              key={b.id}
              className={`overflow-hidden rounded-lg border bg-card ${
                isCancelled ? "border-destructive/40" : ""
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-secondary px-5 py-3">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <BusFront className="size-4" />
                  {b.trips.operators?.name}
                  {b.booking_group_id && (
                    <span className="rounded-full border bg-background px-2 py-0.5 text-[10px] uppercase">
                      Round-trip
                    </span>
                  )}
                </span>
                {isCancelled ? (
                  <span className="rounded-full bg-destructive px-2.5 py-0.5 text-[10px] font-bold uppercase text-destructive-foreground">
                    Cancelled
                  </span>
                ) : (
                  <span className="text-xs font-semibold">
                    {b.payment_status === "paid"
                      ? "Payment confirmed"
                      : b.payment_status === "refunded"
                        ? "Marked refunded"
                        : b.hold_expires_at
                          ? `Pending · Hold until ${time(b.hold_expires_at)}`
                          : "Payment pending"}
                  </span>
                )}
              </div>
              <div className="grid gap-5 p-5 md:grid-cols-[1fr_auto]">
                <div>
                  <h2 className="text-2xl">
                    {b.trips.origin} → {b.trips.destination}
                  </h2>
                  <p className="mt-2 flex items-center gap-2 text-sm">
                    <CalendarDays className="size-4" />
                    {day(b.trips.depart_at)} · {time(b.trips.depart_at)} departure
                  </p>
                  <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                    <MapPin className="size-4" />
                    {b.pickup?.name ?? "Main station"} → {b.dropoff?.name ?? b.trips.destination}
                  </p>
                  <p className="mt-3 text-sm">
                    Seats{" "}
                    <strong>
                      {b.seat_codes?.length
                        ? b.seat_codes.join(", ")
                        : b.seat_numbers.join(", ") || `${b.seats} assigned by operator`}
                    </strong>{" "}
                    · Ref <strong>{b.ticket_code}</strong>
                  </p>
                  {tab === "upcoming" &&
                    new Date(b.trips.depart_at).getTime() - Date.now() < 86400000 && (
                      <p className="mt-3 text-sm font-semibold text-accent">
                        Departure reminder · {day(b.trips.depart_at)} at {time(b.trips.depart_at)}
                      </p>
                    )}

                  {tab === "completed" && (
                    <div className="mt-4 border-t pt-3">
                      {b.my_rating ? (
                        <p className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                          <Star className="size-3.5 fill-amber-500 text-amber-500" /> You rated this
                          journey {b.my_rating}/5
                        </p>
                      ) : (
                        <RatingBar onRate={(r, c) => submitRating(b.id, r, c)} />
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 md:flex-col md:items-end">
                  <strong>{kwacha(b.total)}</strong>
                  {isCancelled ? (
                    <span className="rounded-lg bg-destructive/10 px-3 py-1.5 text-xs font-semibold text-destructive">
                      Cancelled · Seats released
                    </span>
                  ) : (
                    <>
                      <Button asChild>
                        <Link to="/ticket/$code" params={{ code: b.ticket_code }}>
                          View ticket <ArrowRight className="size-4" />
                        </Link>
                      </Button>
                      {tab === "upcoming" && (
                        <>
                          <Button asChild variant="outline">
                            <Link
                              to="/ticket/$code"
                              params={{ code: b.ticket_code }}
                              search={{ tracking: true }}
                            >
                              <MapPin className="size-4" /> Track bus
                            </Link>
                          </Button>
                      {b.status === "booked" &&
                        b.trips.live_status !== "departed" &&
                        b.trips.live_status !== "arrived" && (
                          <Button
                            type="button"
                            variant="outline"
                            className="border-destructive/40 text-destructive hover:bg-destructive/5"
                            onClick={async () => {
                              if (!window.confirm(`Cancel booking ${b.ticket_code}? Your seats will be released.`)) {
                                return;
                              }
                              try {
                                await bookingsService.cancelBooking(b.id);
                                toast.success("Booking cancelled and seats released.");
                                qc.invalidateQueries({ queryKey: ["my-trips"] });
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : "Could not cancel booking");
                              }
                            }}
                          >
                            Cancel booking
                          </Button>
                        )}
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            </article>
            );
          })
        )}
      </div>

      <div className="mt-6 flex items-center justify-between">
        <Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
          <ChevronLeft /> Previous
        </Button>
        <span className="text-sm text-muted-foreground">Page {page + 1}</span>
        <Button
          variant="outline"
          disabled={bookings.length < 50}
          onClick={() => setPage(page + 1)}
        >
          Next <ChevronRight />
        </Button>
      </div>
    </main>
  );
}

function RatingBar({ onRate }: { onRate: (rating: number, comment: string) => Promise<void> }) {
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onRate(stars, comment);
        setBusy(false);
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <span className="text-xs font-semibold">Rate trip:</span>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          onClick={() => setStars(n)}
          aria-label={`Rate ${n} stars`}
          className="p-0.5"
        >
          <Star
            className={`size-4 ${
              n <= stars ? "fill-amber-500 text-amber-500" : "text-muted-foreground"
            }`}
          />
        </button>
      ))}
      <input
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Quick review (optional)"
        className="rounded-lg border bg-background px-2.5 py-1 text-xs"
      />
      <button
        disabled={busy}
        type="submit"
        className="rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground"
      >
        Submit
      </button>
    </form>
  );
}
