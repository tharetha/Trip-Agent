import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useEffect } from "react";
import { day, kwacha, liveLabel, paymentLabel, time } from "@/lib/bus";
import { useSession } from "@/hooks/use-session";
import { Button } from "@/components/ui/button";
import { DigitalTicket } from "@/components/digital-ticket";
import { TripTracking } from "@/components/trip-tracking";
import { bookingsService } from "@/services/bookings.service";

export const Route = createFileRoute("/ticket/$code")({
  validateSearch: (s: Record<string, unknown>): { tracking?: boolean } => ({
    tracking: s["tracking"] === true || s["tracking"] === "true",
  }),
  head: () => ({
    meta: [
      { title: "Your bus ticket — Trip Agent" },
      {
        name: "description",
        content: "Your Trip Agent bus ticket, live trip status and boarding details.",
      },
      { property: "og:title", content: "Your bus ticket — Trip Agent" },
      { property: "og:description", content: "Ticket and live trip status." },
      { name: "robots", content: "noindex" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Ticket,
});

function Ticket() {
  const { code } = Route.useParams();
  const { user, ready } = useSession();
  const { tracking } = Route.useSearch();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["ticket", code, user?.id],
    enabled: ready && !!user,
    refetchInterval: 60000,
    queryFn: () => bookingsService.getTicket(code),
  });

  useEffect(() => {
    if (tracking && q.data) document.getElementById("tracking")?.scrollIntoView({ block: "start" });
  }, [tracking, q.data]);

  if (!ready) return <main className="mx-auto max-w-lg px-4 py-12">Loading…</main>;
  if (!user)
    return (
      <main className="mx-auto max-w-lg px-4 py-12">
        <h1 className="text-3xl">Your ticket is private</h1>
        <p className="mt-3 text-muted-foreground">Sign in with the account used for this booking.</p>
        <Button asChild className="mt-6">
          <Link to="/auth" search={{ redirect: `/ticket/${code}` }}>
            Sign in to view ticket
          </Link>
        </Button>
      </main>
    );
  if (q.isLoading) return <main className="mx-auto max-w-lg px-4 py-12">Loading…</main>;
  if (q.isError)
    return (
      <main className="mx-auto max-w-lg px-4 py-12">
        <h1 className="text-2xl">Ticket could not be loaded</h1>
        <Button className="mt-4" onClick={() => q.refetch()}>
          Try again
        </Button>
      </main>
    );
  const t = q.data;
  if (!t)
    return (
      <main className="mx-auto max-w-lg px-4 py-12 text-center">
        <h1 className="text-2xl font-semibold">Ticket not found in your account</h1>
        <Link to="/track" className="mt-4 inline-block underline">
          Try another code
        </Link>
      </main>
    );

  const eta = new Date(new Date(t.eta_at).getTime() + t.delay_minutes * 60000).toISOString();
  const seatSummary = t.seat_codes?.length
    ? t.seat_codes.join(", ")
    : t.seat_numbers?.length
      ? t.seat_numbers.join(", ")
      : String(t.seats);

  return (
    <main className="mx-auto max-w-lg px-4 py-10">
      <Button asChild variant="ghost" className="mb-4">
        <Link to="/my-trips">← My Trips</Link>
      </Button>
      <h1 className="mb-5 text-3xl">Your booking</h1>
      {t.status === "cancelled" || t.booking?.trips?.status === "cancelled" ? (
        <p className="mt-6 font-semibold text-destructive">
          Cancelled · Digital tickets are not valid.
        </p>
      ) : t.payment_status !== "paid" ? (
        <>
          <div className="overflow-hidden rounded-2xl bg-card shadow-lg">
            <div className="bg-primary p-6 text-primary-foreground">
              <p className="text-xs uppercase opacity-80">Ticket code</p>
              <p className="font-display text-4xl tracking-widest">{t.ticket_code}</p>
              <p className="mt-2 text-sm opacity-90">
                {t.operator_name} · {t.bus_type}
                {t.bus_name ? ` · ${t.bus_name}` : ""}
              </p>
            </div>
            <div className="space-y-4 p-6">
              <div
                className={`rounded-xl p-3 text-sm font-bold ${
                  t.live_status === "delayed" ? "bg-destructive/10 text-destructive" : "bg-secondary"
                }`}
              >
                Live status: {liveLabel(t.live_status)}
                {t.delay_minutes > 0 ? ` · ${t.delay_minutes} min late` : ""}
              </div>
              <div className="flex justify-between">
                <div>
                  <p className="text-2xl font-bold">{time(t.depart_at)}</p>
                  <p className="text-sm">{t.origin}</p>
                  <p className="text-xs text-muted-foreground">{day(t.depart_at)}</p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-bold">{time(eta)}</p>
                  <p className="text-sm">{t.destination}</p>
                  <p className="text-xs text-muted-foreground">ETA</p>
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <Item k="Passenger" v={t.passenger_name} />
                <Item k="Seats" v={seatSummary} />
                <Item
                  k="Pick-up"
                  v={t.pickup ? `${t.pickup}${t.pickup_time ? " · " + time(t.pickup_time) : ""}` : "Main station"}
                />
                <Item k="Drop-off" v={t.dropoff ?? "Main station"} />
                <Item k="Total" v={kwacha(t.total)} />
                <Item
                  k="Payment"
                  v={`${paymentLabel(t.payment_method)} · Awaiting confirmation`}
                />
              </dl>
              <p className="text-xs text-muted-foreground">
                Show this code at the Dispatcher desk to pay and unlock your QR pass (you can also pay before trip day). Questions? Call {t.operator_name} on {t.operator_phone}.
              </p>
            </div>
          </div>
          <section className="mt-6 rounded-lg bg-secondary p-5">
            <h2 className="text-xl">Awaiting payment confirmation</h2>
            <p className="mt-2 text-sm">
              Your seats are booked. QR tickets are generated immediately after the{" "}
              {t.payment_method === "cash" ? "Dispatcher verifies your cash payment (at boarding or ahead of travel day)" : "payment is confirmed"}.
              {t.hold_expires_at && ` Hold expires at ${time(t.hold_expires_at)} if unpaid.`}
            </p>
          </section>
        </>
      ) : (
        <div className="space-y-5">
          {t.booking?.passenger_tickets.map((pt) => (
            <DigitalTicket
              key={pt.id}
              ticket={{
                reference: pt.ticket_code || t.ticket_code,
                passenger: pt.passenger_name,
                seat: pt.seat_no,
                seatCode: pt.seat_code,
                operator: t.operator_name,
                busType: t.bus_type,
                busName: t.bus_name,
                origin: t.origin,
                destination: t.destination,
                depart: t.depart_at,
                eta,
                pickup: t.pickup ?? "Main station",
                pickupTime: t.pickup_time,
                dropoff: t.dropoff ?? "Main station",
                dropoffTime: t.dropoff_time,
                serviceMode: t.service_mode,
                total:
                  pt.unit_price ??
                  (t.seats > 0 ? Number((t.total / t.seats).toFixed(2)) : t.total),
                paymentMethod: t.payment_method,
                liveStatus: t.live_status,
                delayMinutes: t.delay_minutes,
                operatorPhone: t.operator_phone,
                token: pt.verification_token,
                usedAt: pt.used_at,
                boardingStatus: pt.boarding_status,
                disembarkedAt: pt.disembarked_at,
              }}
            />
          ))}
        </div>
      )}

      {t.booking?.id &&
        t.status === "booked" &&
        t.live_status !== "departed" &&
        t.live_status !== "arrived" && (
          <div className="mt-4">
            <Button
              type="button"
              variant="outline"
              className="w-full border-destructive/40 text-destructive hover:bg-destructive/5"
              onClick={async () => {
                if (!window.confirm(`Cancel booking ${t.ticket_code}? Your seats will be released.`)) {
                  return;
                }
                try {
                  await bookingsService.cancelBooking(t.booking!.id);
                  toast.success("Booking cancelled and seats released.");
                  qc.invalidateQueries({ queryKey: ["ticket", code] });
                  qc.invalidateQueries({ queryKey: ["my-trips"] });
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not cancel booking");
                }
              }}
            >
              Cancel booking
            </Button>
          </div>
        )}

      {t.status !== "cancelled" &&
        t.booking?.trips &&
        t.booking.trips.status !== "cancelled" && <TripTracking trip={t.booking.trips} />}

      <section className="mt-8 border-t pt-6">
        <h2 className="text-2xl">Booking updates</h2>
        <p className="mt-2 text-xs text-muted-foreground">
          Updates appear here (cached offline when opened).
        </p>
        {t.updates.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">No new updates.</p>
        ) : (
          <ul className="mt-4 space-y-4">
            {t.updates.map((u) => (
              <li key={u.id} className="border-l-2 border-primary pl-4">
                <p className="text-sm">{u.message}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {day(u.created_at)} · {time(u.created_at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

function Item({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-xs uppercase text-muted-foreground">{k}</dt>
      <dd className="font-semibold">{v}</dd>
    </div>
  );
}
