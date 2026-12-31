import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { SeatMap } from "@shared/components/SeatMap";
import { VerifiedBadge } from "@shared/components/VerifiedBadge";
import {
  PassengerBioFields,
  defaultPassengerBio,
  type PassengerBioValue,
} from "@shared/components/PassengerBioFields";
import { formatSeatCode, seatTierForSeatNo } from "@shared/lib/bus";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";
import { toggleSeat } from "@/lib/seat-selection";
import { PAYMENT_METHODS, day, duration, kwacha, time } from "@/lib/bus";
import { tripsService } from "@/services/trips.service";
import { bookingsService } from "@/services/bookings.service";

export const Route = createFileRoute("/trip/$id")({
  validateSearch: (
    s: Record<string, unknown>,
  ): {
    seats?: number[];
    returnTrip?: string;
    returnSeats?: number[];
    pickupSeq?: number;
    dropoffSeq?: number;
  } => {
    const parseSeats = (val: unknown) => {
      const raw = Array.isArray(val) ? val : String(val || "").split(",");
      return [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 6);
    };
    const pSeq = Number(s["pickupSeq"]);
    const dSeq = Number(s["dropoffSeq"]);
    return {
      seats: parseSeats(s["seats"]),
      ...(typeof s["returnTrip"] === "string" && s["returnTrip"]
        ? { returnTrip: s["returnTrip"], returnSeats: parseSeats(s["returnSeats"]) }
        : {}),
      ...(Number.isInteger(pSeq) && pSeq > 0 ? { pickupSeq: pSeq } : {}),
      ...(Number.isInteger(dSeq) && dSeq > 1 ? { dropoffSeq: dSeq } : {}),
    };
  },
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Book your bus seat — Trip Agent" },
      {
        name: "description",
        content: "Choose your pick-up and drop-off points, exact seats and payment method.",
      },
      { property: "og:title", content: "Book your bus seat — Trip Agent" },
      { property: "og:description", content: "Pick-up points, prices and arrival times for this trip." },
    ],
  }),
  component: Trip,
});

function Trip() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const searchParams = Route.useSearch();
  const selected: number[] = searchParams.seats ?? [];
  const returnTripId = searchParams.returnTrip;
  const returnSelected: number[] = searchParams.returnSeats ?? [];

  const [pickupSeq, setPickupSeq] = useState<number | undefined>(searchParams.pickupSeq);
  const [dropoffSeq, setDropoffSeq] = useState<number | undefined>(searchParams.dropoffSeq);

  const setSelected = (seats: number[]) =>
    navigate({
      to: "/trip/$id",
      params: { id },
      search: {
        seats,
        ...(pickupSeq ? { pickupSeq } : {}),
        ...(dropoffSeq ? { dropoffSeq } : {}),
        ...(returnTripId ? { returnTrip: returnTripId, returnSeats: returnSelected } : {}),
      },
      replace: true,
    });

  const setReturnSelected = (seats: number[]) =>
    navigate({
      to: "/trip/$id",
      params: { id },
      search: {
        seats: selected,
        ...(pickupSeq ? { pickupSeq } : {}),
        ...(dropoffSeq ? { dropoffSeq } : {}),
        ...(returnTripId ? { returnTrip: returnTripId, returnSeats: seats } : {}),
      },
      replace: true,
    });

  const seats = selected.length;
  const { user, ready } = useSession();
  const [method, setMethod] = useState("airtel");
  const [busy, setBusy] = useState(false);
  const [passengerMap, setPassengerMap] = useState<Record<number, PassengerBioValue>>({});

  const q = useQuery({
    queryKey: ["trip", id, pickupSeq ?? 0, dropoffSeq ?? 0],
    refetchInterval: 15000,
    queryFn: () => tripsService.getDetails(id, pickupSeq, dropoffSeq),
  });

  const quoteQ = useQuery({
    queryKey: ["trip-quote", id, pickupSeq ?? 0, dropoffSeq ?? 0],
    enabled: Boolean(q.data?.trip),
    refetchInterval: 15000,
    queryFn: () => tripsService.getQuote(id, pickupSeq, dropoffSeq),
  });

  const returnQ = useQuery({
    queryKey: ["trip", returnTripId],
    enabled: Boolean(returnTripId),
    refetchInterval: 15000,
    queryFn: () => tripsService.getDetails(returnTripId!),
  });

  if (q.isLoading) return <main className="mx-auto max-w-4xl px-4 py-12">Loading seats &amp; trip details…</main>;
  if (q.isError) {
    return (
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-12">
        <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-6">
          <h1 className="font-display text-xl font-semibold text-destructive">
            Could not load this trip
          </h1>
          <p className="mt-1 text-sm text-destructive/90">
            {q.error instanceof Error ? q.error.message : "An unexpected error occurred."}
          </p>
          <button
            type="button"
            onClick={() => q.refetch()}
            className="mt-4 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
          >
            Try again
          </button>
        </div>
      </main>
    );
  }
  const t = q.data?.trip;
  if (!t) return <main className="mx-auto max-w-4xl px-4 py-12">This trip isn't available.</main>;
  const details = q.data;
  if (!details) return null;

  const orderedStops = [...details.stops].sort(
    (a, b) => (a.stop_sequence ?? 999) - (b.stop_sequence ?? 999),
  );
  const isEnroute = t.service_mode === "enroute_segmented" && orderedStops.length >= 2;
  const minSeq = orderedStops[0]?.stop_sequence ?? 1;
  const maxSeq = orderedStops[orderedStops.length - 1]?.stop_sequence ?? 2;
  const activePickupSeq = isEnroute ? (pickupSeq ?? minSeq) : minSeq;
  const activeDropoffSeq = isEnroute
    ? Math.max(activePickupSeq + 1, dropoffSeq ?? maxSeq)
    : maxSeq;

  const pickups = orderedStops.filter((s) => (s.allow_pickup ?? s.kind === "pickup") && (s.stop_sequence ?? 1) < maxSeq);
  const drops = orderedStops.filter((s) => (s.allow_dropoff ?? s.kind === "dropoff") && (s.stop_sequence ?? 2) > activePickupSeq);

  const activeTaken = quoteQ.data?.takenSeats ?? details.taken;
  const left = quoteQ.data?.seatsLeft ?? details.left;
  const effectiveBasePrice = quoteQ.data?.basePriceZmw ?? Number(t.price);
  const effectiveSeatConfig = quoteQ.data
    ? {
        leftCols: t.seat_config?.leftCols ?? 2,
        rightCols: t.seat_config?.rightCols ?? 2,
        tiers: (t.seat_config?.tiers ?? []).map((tier) => ({
          ...tier,
          price: quoteQ.data?.tierPrices?.[tier.id]?.priceZmw ?? null,
        })),
      }
    : { leftCols: t.seat_config?.leftCols ?? 2, rightCols: t.seat_config?.rightCols ?? 2, tiers: [] };

  const outboundTotal = selected.reduce(
    (sum, sNo) => sum + seatTierForSeatNo(sNo, effectiveBasePrice, effectiveSeatConfig).price,
    0,
  );

  const rt = returnQ.data?.trip;
  const returnTotal = rt
    ? returnSelected.reduce(
        (sum, sNo) => sum + seatTierForSeatNo(sNo, Number(rt.price), rt.seat_config).price,
        0,
      )
    : 0;

  const grandTotal = outboundTotal + returnTotal;

  async function book(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (!user || !seats) return;
    if (rt && returnSelected.length === 0) {
      toast.error("Select your return seats or remove the return trip.");
      return;
    }

    const leadName = String(f.get("name")).trim();
    const leadPhone = String(f.get("phone")).trim();

    const outboundPassengers = selected.map((seatNo, idx) => {
      const bio = passengerMap[seatNo] ?? defaultPassengerBio();
      return {
        seatNo,
        name: idx === 0 ? leadName : (bio.name.trim() || leadName),
        phone: leadPhone,
        gender: bio.gender,
        ageRange: bio.ageRange,
        hasInfant: bio.hasInfant,
        healthNotes: bio.healthNotes.trim() || undefined,
      };
    });

    setBusy(true);
    try {
      const res = await bookingsService.bookItinerary({
        outbound: {
          tripId: id,
          passengerName: leadName,
          phone: leadPhone,
          seats: selected,
          passengers: outboundPassengers,
          pickupStopId:
            orderedStops.find((s) => s.stop_sequence === activePickupSeq)?.id ??
            (String(f.get("pickup") || "") || null),
          dropoffStopId:
            orderedStops.find((s) => s.stop_sequence === activeDropoffSeq)?.id ??
            (String(f.get("dropoff") || "") || null),
          pickupStopSequence: activePickupSeq,
          dropoffStopSequence: activeDropoffSeq,
          paymentMethod: method,
          paymentRef: String(f.get("ref") ?? ""),
        },
        ...(rt && returnSelected.length > 0
          ? {
              returnTrip: {
                tripId: rt.id,
                passengerName: leadName,
                phone: leadPhone,
                seats: returnSelected,
                passengers: returnSelected.map((seatNo) => ({
                  seatNo,
                  name: leadName,
                  phone: leadPhone,
                })),
                pickupStopId: null,
                dropoffStopId: null,
                paymentMethod: method,
                paymentRef: String(f.get("ref") ?? ""),
              },
            }
          : {}),
      });
      if (res.returnTicketCode) {
        toast.success(`Round-trip booked! Return reference: ${res.returnTicketCode}`);
      }
      navigate({ to: "/ticket/$code", params: { code: res.ticketCode } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Booking failed");
      await q.refetch();
      if (returnTripId) await returnQ.refetch();
    } finally {
      setBusy(false);
    }
  }

  const returnParam = returnTripId ? `&returnTrip=${encodeURIComponent(returnTripId)}&returnSeats=${returnSelected.join(",")}` : "";

  return (
    <main className="mx-auto grid max-w-5xl gap-8 px-4 py-10 md:grid-cols-[1fr_380px]">
      <section className="space-y-8">
        <div>
          <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
            {t.operators?.logo_data_url && (
              <img
                src={t.operators.logo_data_url}
                alt={`${t.operators.name} logo`}
                className="size-8 rounded-lg border bg-white object-contain p-0.5"
              />
            )}
            <p className="inline-flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-foreground">{t.operators?.name}</span>
              {t.operators?.approved && <VerifiedBadge size="sm" />}
              <span>
                · {t.bus_type}
                {t.bus_name ? ` · ${t.bus_name}` : ""}
              </span>
            </p>
          </div>
          <h1 className="mt-1 text-3xl font-semibold">
            {t.origin} → {t.destination}
          </h1>
          {(t.driver_name || t.conductor_name || t.is_permanent || t.distance_km) && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
              {t.driver_name && (
                <span className="rounded-full bg-secondary px-3 py-1 font-semibold text-foreground">
                  Driver: {t.driver_name}
                </span>
              )}
              {t.conductor_name && (
                <span className="rounded-full bg-secondary px-3 py-1 font-medium text-foreground">
                  Conductor: {t.conductor_name}
                </span>
              )}
              {t.is_permanent && (
                <span className="rounded-full bg-primary/10 px-3 py-1 font-semibold text-primary">
                  Fixed weekly departure
                </span>
              )}
              {t.distance_km && (
                <span className="rounded-full border px-3 py-1">
                  Distance: {t.distance_km} km
                </span>
              )}
            </div>
          )}
          {t.amenities?.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {t.amenities.map((a) => (
                <span key={a} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">
                  {a}
                </span>
              ))}
            </div>
          )}
          <div className="mt-4 flex items-center gap-4 rounded-2xl bg-card p-5">
            <div>
              <p className="text-2xl font-bold">{time(t.depart_at)}</p>
              <p className="text-xs text-muted-foreground">Departs {day(t.depart_at)}</p>
            </div>
            <div className="flex-1 border-t border-dashed text-center text-xs text-muted-foreground">
              <span className="relative -top-2 bg-card px-2">{duration(t.depart_at, t.eta_at)}</span>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold">{time(t.eta_at)}</p>
              <p className="text-xs text-muted-foreground">ETA {day(t.eta_at)}</p>
            </div>
          </div>
          <div className="mt-6 grid gap-6 sm:grid-cols-2">
            <StopList title="Pick-up points" stops={pickups} />
            <StopList title="Drop-off points" stops={drops} />
          </div>
        </div>

        <div>
          <h2 className="mb-3 text-xl font-semibold">Choose your outbound seats</h2>
          {isEnroute && (
            <div className="mb-4 grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
              <label className="text-xs font-bold uppercase text-muted-foreground">
                Boarding stop
                <select
                  value={activePickupSeq}
                  onChange={(e) => {
                    const nextP = Number(e.target.value);
                    setPickupSeq(nextP);
                    if (activeDropoffSeq <= nextP) {
                      const nextValidDrop = orderedStops.find(
                        (s) => (s.stop_sequence ?? 0) > nextP && (s.allow_dropoff ?? true),
                      )?.stop_sequence;
                      setDropoffSeq(nextValidDrop ?? maxSeq);
                    }
                    setSelected([]);
                  }}
                  className="input mt-1 font-normal normal-case"
                >
                  {pickups.map((s) => (
                    <option key={s.id} value={s.stop_sequence ?? 1}>
                      #{s.stop_sequence ?? 1} {s.name}
                      {s.stop_time ? ` · ${time(s.stop_time)}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold uppercase text-muted-foreground">
                Drop-off stop
                <select
                  value={activeDropoffSeq}
                  onChange={(e) => {
                    setDropoffSeq(Number(e.target.value));
                    setSelected([]);
                  }}
                  className="input mt-1 font-normal normal-case"
                >
                  {drops.map((s) => (
                    <option key={s.id} value={s.stop_sequence ?? maxSeq}>
                      #{s.stop_sequence ?? maxSeq} {s.name}
                      {s.stop_time ? ` · ${time(s.stop_time)}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Segment pricing &amp; seat availability updated for{" "}
                <strong>
                  {quoteQ.data?.pickupStopName ?? t.origin} →{" "}
                  {quoteQ.data?.dropoffStopName ?? t.destination}
                </strong>
                . Origin-priority seats open for intermediate stops once booked from the starting
                point up to your boarding stop (or after departure from origin).
              </p>
              {activePickupSeq > minSeq && left <= 0 && !quoteQ.isLoading && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-50 p-3 text-xs text-amber-950 sm:col-span-2">
                    <strong>Origin-priority boarding applies:</strong> No seats are currently open
                    from this intermediate stop yet. Seats become available once an earlier
                    passenger books up to this stop, or after the bus departs from the starting
                    station.
                  </div>
                )}
            </div>
          )}
          <SeatMap
            seatsTotal={t.seats_total}
            basePrice={effectiveBasePrice}
            seatConfig={effectiveSeatConfig}
            taken={activeTaken}
            selected={selected}
            onToggle={(n) => setSelected(toggleSeat(selected, n, activeTaken))}
          />
        </div>

        {rt && returnQ.data && (
          <div className="border-t pt-6">
            <h2 className="mb-1 text-xl font-semibold">
              Return trip seats: {rt.origin} → {rt.destination}
            </h2>
            <p className="mb-3 text-xs text-muted-foreground">
              {day(rt.depart_at)} · {time(rt.depart_at)} → {time(rt.eta_at)}
            </p>
            <SeatMap
              seatsTotal={rt.seats_total}
              basePrice={Number(rt.price)}
              seatConfig={rt.seat_config}
              taken={returnQ.data.taken}
              selected={returnSelected}
              onToggle={(n) => setReturnSelected(toggleSeat(returnSelected, n, returnQ.data!.taken))}
            />
          </div>
        )}
      </section>

      <form onSubmit={book} className="h-fit space-y-3 rounded-2xl bg-card p-6 shadow-sm">
        <p className="text-2xl font-bold text-accent">
          {kwacha(effectiveBasePrice)}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            {isEnroute ? "for selected segment" : "base per seat"}
          </span>
        </p>
        <p className="text-xs font-medium text-muted-foreground">
          {t.service_mode === "enroute_segmented"
            ? `${quoteQ.data?.pickupStopName ?? t.origin} → ${quoteQ.data?.dropoffStopName ?? t.destination} (Enroute)`
            : `${t.origin} → ${t.destination} (Direct Express)`}
        </p>
        <p className="text-sm text-muted-foreground">{left} seats left</p>
        <input name="name" required placeholder="Lead passenger full name" className="input" />
        <input
          name="phone"
          required
          minLength={9}
          type="tel"
          placeholder="Phone (e.g. 0971234567)"
          className="input"
        />
        <p className="text-sm font-semibold">
          Selected seats:{" "}
          {selected.length
            ? selected.map((n) => formatSeatCode(n, t.seat_config)).join(", ")
            : "None"}
        </p>

        {selected.length > 0 && (
          <div className="space-y-2">
            {selected.map((sNo, idx) => {
              const code = formatSeatCode(sNo, t.seat_config);
              return (
                <PassengerBioFields
                  key={sNo}
                  seatCode={code}
                  isLead={idx === 0}
                  compact
                  value={passengerMap[sNo] ?? defaultPassengerBio()}
                  onChange={(next) =>
                    setPassengerMap((prev) => ({
                      ...prev,
                      [sNo]: next,
                    }))
                  }
                />
              );
            })}
          </div>
        )}

        {!isEnroute && pickups.length > 0 && (
          <select name="pickup" required className="input">
            <option value="">Choose pick-up point</option>
            {pickups.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.stop_time ? ` · ${time(s.stop_time)}` : ""}
              </option>
            ))}
          </select>
        )}
        {!isEnroute && drops.length > 0 && (
          <select name="dropoff" required className="input">
            <option value="">Choose drop-off point</option>
            {drops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}

        {user && (
          <>
            <p className="pt-2 text-xs font-bold uppercase text-muted-foreground">Payment</p>
            <div className="grid grid-cols-2 gap-2">
              {PAYMENT_METHODS.map((m) => (
                <Button
                  type="button"
                  key={m.value}
                  onClick={() => setMethod(m.value)}
                  className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
                    method === m.value ? "border-accent bg-accent/10" : ""
                  }`}
                >
                  {m.label}
                </Button>
              ))}
            </div>
            {method === "cash" ? (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Cash at boarding seats are held for <strong>24 hours</strong>. Pay at the
                operator&apos;s dispatcher booth within 24 hours to generate your QR ticket before
                the seat is automatically reclaimed.
              </p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Send {kwacha(grandTotal)} to the operator on {t.operators?.phone}, then enter the
                  transaction ID. Seats are held for 15 minutes pending confirmation.
                </p>
                <input name="ref" required placeholder="Transaction ID" className="input" />
              </>
            )}
          </>
        )}

        <div className="flex justify-between text-sm">
          <span>Outbound ({seats} seat{seats === 1 ? "" : "s"})</span>
          <span>{kwacha(outboundTotal)}</span>
        </div>
        {rt && (
          <div className="flex justify-between text-sm">
            <span>Return ({returnSelected.length} seat{returnSelected.length === 1 ? "" : "s"})</span>
            <span>{kwacha(returnTotal)}</span>
          </div>
        )}
        <div className="flex justify-between border-t pt-3 font-bold">
          <span>Total</span>
          <span>{kwacha(grandTotal)}</span>
        </div>

        {ready && !user ? (
          <Button asChild className="w-full">
            <Link
              to="/auth"
              search={{ redirect: `/trip/${id}?seats=${selected.join(",")}${returnParam}` }}
            >
              Sign in to book
            </Link>
          </Button>
        ) : (
          <Button
            disabled={
              busy ||
              !seats ||
              left < 1 ||
              selected.some((n) => activeTaken.includes(n)) ||
              Boolean(rt && returnSelected.length === 0)
            }
            className="w-full"
            type="submit"
          >
            {busy ? "Booking…" : rt ? "Confirm round-trip booking" : "Confirm booking"}
          </Button>
        )}
      </form>
    </main>
  );
}

function StopList({
  title,
  stops,
}: {
  title: string;
  stops: { id: string; name: string; stop_time: string | null }[];
}) {
  return (
    <div>
      <h2 className="mb-2 font-semibold">{title}</h2>
      {stops.length === 0 ? (
        <p className="text-sm text-muted-foreground">Main bus station</p>
      ) : (
        <ul className="space-y-2 border-l-2 border-accent pl-4 text-sm">
          {stops.map((s) => (
            <li key={s.id}>
              <b>{time(s.stop_time)}</b> · {s.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
