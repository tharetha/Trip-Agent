import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Bell,
  BusFront,
  CalendarDays,
  Compass,
  LogOut,
  MapPin,
  Package,
  Repeat,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Ticket,
  User,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import heroFalls from "@/assets/hero-falls.jpg";
import { AuthPanel } from "@shared/components/AuthPanel";
import { DigitalTicket } from "@shared/components/DigitalTicket";
import { ParcelLiveMap } from "@shared/components/ParcelLiveMap";
import { ParcelTimeline } from "@shared/components/ParcelTimeline";
import {
  PassengerBioFields,
  defaultPassengerBio,
  type PassengerBioValue,
} from "@shared/components/PassengerBioFields";
import { ProfilePanel } from "@shared/components/ProfilePanel";
import { SeatMap } from "@shared/components/SeatMap";
import { TripTracking } from "@shared/components/TripTracking";
import { VerifiedBadge } from "@shared/components/VerifiedBadge";
import { useSession } from "@shared/hooks/use-session";
import {
  CITIES,
  PAYMENT_METHODS,
  day,
  duration,
  formatSeatCode,
  kwacha,
  liveLabel,
  paymentLabel,
  seatTierForSeatNo,
  time,
} from "@shared/lib/bus";
import { tripGroup, type TripGroup } from "@shared/lib/customer-trips";
import { toggleSeat } from "@shared/lib/seat-selection";
import { authService } from "@shared/services/auth.service";
import { bookingsService } from "@shared/services/bookings.service";
import { parcelsService } from "@shared/services/parcels.service";
import { tripsService, type SearchTrip } from "@shared/services/trips.service";

type UserTab = "explore" | "trips" | "track" | "account";

const POPULAR_ROUTES = [
  ["Lusaka", "Livingstone", "6h 30m"],
  ["Lusaka", "Kitwe", "5h"],
  ["Ndola", "Lusaka", "4h 30m"],
  ["Lusaka", "Chipata", "7h"],
] as const;

export function App() {
  const { user } = useSession();
  const qc = useQueryClient();
  const [tab, setTab] = useState<UserTab>("explore");
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [selectedReturnId, setSelectedReturnId] = useState<string | null>(null);
  const [selectedTicketCode, setSelectedTicketCode] = useState<string | null>(null);

  const firstName = user?.fullName?.trim().split(/\s+/)[0] || "";

  const notifBadgeQ = useQuery({
    queryKey: ["my-parcel-notifs", user?.id],
    enabled: Boolean(user),
    refetchInterval: 20_000,
    queryFn: () => parcelsService.getNotifications(),
  });
  const unreadNotifCount = (notifBadgeQ.data ?? []).filter((n) => !n.read_at).length;

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await authService.logout();
    setTab("explore");
    toast.success("Signed out");
  }

  const nonTravellerRole = user
    ? user.roles.includes("admin")
      ? "admin"
      : user.operatorRole
    : null;

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-background pb-20">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-background/95 px-4 py-3 backdrop-blur">
        <div>
          <p className="font-display text-2xl font-semibold text-primary">
            Trip Agent<span className="text-accent">.</span>
          </p>
          <p className="text-[11px] text-muted-foreground">
            {nonTravellerRole
              ? `${nonTravellerRole.toUpperCase()} account (restricted)`
              : user
                ? `Hi, ${firstName || "Traveller"}`
                : "Guest browsing mode"}
          </p>
        </div>
        {user ? (
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold"
          >
            <LogOut className="size-3.5" /> Sign out
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setTab("account")}
            className="rounded-full bg-primary px-4 py-1.5 text-xs font-bold text-primary-foreground"
          >
            Sign in
          </button>
        )}
      </header>

      <main className="flex-1 px-4 py-4">
        {nonTravellerRole ? (
          <section className="mt-6 space-y-4 rounded-2xl border border-amber-500/40 bg-card p-6 text-center">
            <ShieldCheck className="mx-auto size-10 text-amber-600" />
            <div className="space-y-1">
              <h1 className="text-lg font-bold">Traveller Account Required</h1>
              <p className="text-xs text-muted-foreground">
                This app is strictly for passengers.{" "}
                {nonTravellerRole === "admin"
                  ? "Admin accounts must sign in on the Admin Command Center web portal."
                  : nonTravellerRole === "owner"
                    ? "Company Owner accounts must sign in on the Operator Web Portal."
                    : `Your ${nonTravellerRole} account must sign in on the Trip Agent Crew App.`}
              </p>
            </div>
            <button
              type="button"
              onClick={signOut}
              className="w-full rounded-xl bg-primary py-2.5 text-sm font-bold text-primary-foreground"
            >
              Sign out &amp; switch account
            </button>
          </section>
        ) : (
          <>
        {tab === "explore" && (
          <ExploreTab
            selectedTripId={selectedTripId}
            selectedReturnId={selectedReturnId}
            onSelectTrip={(id, retId) => {
              setSelectedTripId(id);
              setSelectedReturnId(retId ?? null);
            }}
            onBooked={(code) => {
              setSelectedTripId(null);
              setSelectedReturnId(null);
              setSelectedTicketCode(code);
              setTab("trips");
            }}
            onRequireAuth={() => setTab("account")}
            onOpenTrips={() => setTab("trips")}
            onOpenTrack={() => setTab("track")}
          />
        )}

        {tab === "trips" && (
          <MyTripsTab
            selectedCode={selectedTicketCode}
            onSelectCode={setSelectedTicketCode}
            onNeedAuth={() => setTab("account")}
            onFindBuses={() => setTab("explore")}
          />
        )}

        {tab === "track" && (
          <TrackTicketTab
            onOpenTicket={(code) => {
              setSelectedTicketCode(code);
              setTab("trips");
            }}
            onNeedAuth={() => setTab("account")}
          />
        )}

        {tab === "account" && (
          <AccountTab
            onAuthenticated={() => {
              if (selectedTripId) setTab("explore");
              else setTab("trips");
            }}
            onOpenTrips={() => setTab("trips")}
            onOpenTrack={() => setTab("track")}
          />
        )}
          </>
        )}
      </main>

      {!nonTravellerRole && (
      <nav className="fixed bottom-0 left-1/2 z-40 flex w-full max-w-md -translate-x-1/2 border-t bg-card px-2 py-1.5">
        <NavTab
          active={tab === "explore"}
          onClick={() => setTab("explore")}
          icon={<Compass className="size-4" />}
          label="Buses"
        />
        <NavTab
          active={tab === "trips"}
          onClick={() => setTab("trips")}
          icon={<Ticket className="size-4" />}
          label="My Trips"
        />
        <NavTab
          active={tab === "track"}
          onClick={() => setTab("track")}
          icon={<Search className="size-4" />}
          label="Track"
          badge={unreadNotifCount}
        />
        <NavTab
          active={tab === "account"}
          onClick={() => setTab("account")}
          icon={<User className="size-4" />}
          label="Account"
        />
      </nav>
      )}
    </div>
  );
}

function NavTab({
  active,
  onClick,
  icon,
  label,
  badge = 0,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  badge?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] font-semibold ${
        active ? "text-primary" : "text-muted-foreground"
      }`}
    >
      <span className="relative">
        {icon}
        {badge > 0 && (
          <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-bold text-destructive-foreground">
            {badge > 9 ? "9+" : badge}
          </span>
        )}
      </span>
      <span>{label}</span>
    </button>
  );
}

function ExploreTab({
  selectedTripId,
  selectedReturnId,
  onSelectTrip,
  onBooked,
  onRequireAuth,
  onOpenTrips,
  onOpenTrack,
}: {
  selectedTripId: string | null;
  selectedReturnId: string | null;
  onSelectTrip: (id: string | null, returnId?: string | null) => void;
  onBooked: (code: string) => void;
  onRequireAuth: () => void;
  onOpenTrips: () => void;
  onOpenTrack: () => void;
}) {
  const { user } = useSession();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [date, setDate] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState<{
    from: string;
    to: string;
    date: string;
  } | null>(null);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const [roundTrip, setRoundTrip] = useState(false);
  const [returnDate, setReturnDate] = useState("");
  const [pairedReturnId, setPairedReturnId] = useState("");
  const [seats, setSeats] = useState<number[]>([]);
  const [returnSeats, setReturnSeats] = useState<number[]>([]);
  const [pickupSeq, setPickupSeq] = useState<number | undefined>(undefined);
  const [dropoffSeq, setDropoffSeq] = useState<number | undefined>(undefined);
  const [selectedSegmentPrice, setSelectedSegmentPrice] = useState<number | null>(null);
  const [selectedSegmentLabel, setSelectedSegmentLabel] = useState<{ origin: string; destination: string } | null>(null);
  const [seatBios, setSeatBios] = useState<Record<number, PassengerBioValue>>({});
  const [method, setMethod] = useState("airtel");
  const [busy, setBusy] = useState(false);

  const searchQ = useQuery({
    queryKey: ["user-search", submittedSearch?.from ?? "", submittedSearch?.to ?? "", submittedSearch?.date ?? "", page],
    enabled: Boolean(submittedSearch),
    queryFn: () =>
      tripsService.searchPaged({
        from: submittedSearch!.from,
        to: submittedSearch!.to,
        date: submittedSearch!.date,
        page,
        limit: PAGE_SIZE,
      }),
  });

  function runSearch(next?: { from?: string; to?: string; date?: string }) {
    const f = (next?.from ?? from).trim();
    const t = (next?.to ?? to).trim();
    const d = (next?.date ?? date).trim();
    if (!f && !t && !d) {
      toast.info("Enter a departure city, destination, or travel date to search buses.");
      return;
    }
    setPage(1);
    setSubmittedSearch({ from: f, to: t, date: d });
  }

  const returnSearchQ = useQuery({
    queryKey: ["user-return-search", to, from, returnDate],
    enabled: roundTrip && Boolean(returnDate),
    queryFn: () => tripsService.search({ from: to, to: from, date: returnDate }),
  });

  const detailQ = useQuery({
    queryKey: ["user-trip", selectedTripId, pickupSeq ?? 0, dropoffSeq ?? 0],
    enabled: Boolean(selectedTripId),
    refetchInterval: 15_000,
    queryFn: () => tripsService.getDetails(selectedTripId!, pickupSeq, dropoffSeq),
  });

  const quoteQ = useQuery({
    queryKey: ["user-trip-quote", selectedTripId, pickupSeq ?? 0, dropoffSeq ?? 0],
    enabled: Boolean(selectedTripId && detailQ.data?.trip),
    refetchInterval: 15_000,
    queryFn: () => {
      const stops = [...(detailQ.data?.stops ?? [])].sort(
        (a, b) => (a.stop_sequence ?? 999) - (b.stop_sequence ?? 999),
      );
      const isEn = detailQ.data?.trip?.service_mode === "enroute_segmented" && stops.length >= 2;
      const minS = stops[0]?.stop_sequence ?? 1;
      const maxS = stops[stops.length - 1]?.stop_sequence ?? 2;
      const pS = isEn ? (pickupSeq ?? minS) : minS;
      const dS = isEn ? Math.max(pS + 1, dropoffSeq ?? maxS) : maxS;
      return tripsService.getQuote(selectedTripId!, pS, dS);
    },
  });

  const returnDetailQ = useQuery({
    queryKey: ["user-trip", selectedReturnId],
    enabled: Boolean(selectedReturnId),
    refetchInterval: 15_000,
    queryFn: () => tripsService.getDetails(selectedReturnId!),
  });

  useEffect(() => {
    const t = detailQ.data?.trip;
    if (!t || t.service_mode !== "enroute_segmented") return;
    const minSeq =
      [...(detailQ.data?.stops ?? [])].sort(
        (a, b) => (a.stop_sequence ?? 999) - (b.stop_sequence ?? 999),
      )[0]?.stop_sequence ?? 1;
    const activeP = pickupSeq ?? minSeq;
    const avail = quoteQ.data?.seatsLeft ?? detailQ.data?.left ?? 0;
    if (activeP > minSeq && avail <= 0 && !quoteQ.isLoading) {
      toast.warning(
        "Origin-priority boarding applies: No seats are currently open from this intermediate stop yet. Seats open once an earlier passenger books up to this stop (or after the bus departs from origin).",
        { id: "user-origin-priority" },
      );
    }
  }, [detailQ.data, quoteQ.data, quoteQ.isLoading, pickupSeq]);

  if (selectedTripId && detailQ.data?.trip) {
    const t = detailQ.data.trip;
    const rt = returnDetailQ.data?.trip;
    const orderedStops = [...detailQ.data.stops].sort(
      (a, b) => (a.stop_sequence ?? 999) - (b.stop_sequence ?? 999),
    );
    const isEnroute = t.service_mode === "enroute_segmented" && orderedStops.length >= 2;
    const minSeq = orderedStops[0]?.stop_sequence ?? 1;
    const maxSeq = orderedStops[orderedStops.length - 1]?.stop_sequence ?? 2;
    const activePickupSeq = isEnroute ? (pickupSeq ?? minSeq) : minSeq;
    const activeDropoffSeq = isEnroute ? Math.max(activePickupSeq + 1, dropoffSeq ?? maxSeq) : maxSeq;

    const pickups = orderedStops.filter((s) => (s.allow_pickup ?? s.kind === "pickup") && (s.stop_sequence ?? 1) < maxSeq);
    const drops = orderedStops.filter((s) => (s.allow_dropoff ?? s.kind === "dropoff") && (s.stop_sequence ?? 2) > activePickupSeq);

    const activeTaken = quoteQ.data?.takenSeats ?? detailQ.data.taken;
    const activeSeatsLeft = quoteQ.data?.seatsLeft ?? detailQ.data.left;
    const isIntermediateBlocked =
      isEnroute && activePickupSeq > minSeq && activeSeatsLeft <= 0 && !quoteQ.isLoading;
    const effectiveBasePrice =
      quoteQ.data?.basePriceZmw ??
      (isEnroute && selectedSegmentPrice !== null ? selectedSegmentPrice : Number(t.price));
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

    const outboundTotal = seats.reduce(
      (sum, s) => sum + seatTierForSeatNo(s, effectiveBasePrice, effectiveSeatConfig).price,
      0,
    );
    const returnTotal = rt
      ? returnSeats.reduce(
          (sum, s) => sum + seatTierForSeatNo(s, Number(rt.price), rt.seat_config).price,
          0,
        )
      : 0;
    const total = outboundTotal + returnTotal;

    return (
      <section className="space-y-4">
        <button
          type="button"
          onClick={() => {
            onSelectTrip(null, null);
            setSeats([]);
            setReturnSeats([]);
            setSeatBios({});
            setPickupSeq(undefined);
            setDropoffSeq(undefined);
            setSelectedSegmentPrice(null);
            setSelectedSegmentLabel(null);
          }}
          className="text-xs font-semibold text-primary underline"
        >
          ← Back to buses
        </button>

        <div className="rounded-2xl border bg-card p-4 shadow-sm">
          <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
            {t.operators?.logo_data_url && (
              <img
                src={t.operators.logo_data_url}
                alt={`${t.operators.name} logo`}
                className="size-7 rounded-lg border bg-white object-contain p-0.5"
              />
            )}
            <p className="inline-flex flex-wrap items-center gap-1">
              <span className="font-semibold text-foreground">{t.operators?.name}</span>
              {t.operators?.approved && <VerifiedBadge size="xs" />}
              <span>
                · {t.bus_type} · {isEnroute ? "Enroute Bus" : "Direct Express"}
              </span>
            </p>
          </div>
          <h1 className="text-xl font-semibold">
            {t.origin} → {t.destination}
          </h1>
          <p className="text-xs text-muted-foreground">
            {day(t.depart_at)} · {time(t.depart_at)} → {time(t.eta_at)} ({duration(t.depart_at, t.eta_at)})
          </p>
          {t.amenities?.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {t.amenities.map((a) => (
                <span key={a} className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium">
                  {a}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-primary/25 bg-primary/5 px-4 py-3.5 text-center">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            {selectedSegmentLabel?.origin ?? quoteQ.data?.pickupStopName ?? t.origin} →{" "}
            {selectedSegmentLabel?.destination ?? quoteQ.data?.dropoffStopName ?? t.destination}
          </p>
          <p className="mt-1 font-display text-4xl font-bold tracking-tight text-primary">
            {seats.length === 0 ? "K 0.00" : kwacha(total)}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {seats.length === 0
              ? `${activeSeatsLeft} seat${activeSeatsLeft === 1 ? "" : "s"} available · Tap a seat below to see your fare`
              : `${seats.length} seat${seats.length === 1 ? "" : "s"} selected (${seats.map((n) => formatSeatCode(n, t.seat_config)).join(", ")})`}
          </p>
          {isIntermediateBlocked && (
            <div className="mt-2.5 rounded-lg border border-amber-500/40 bg-amber-50 p-2.5 text-left text-[11px] text-amber-950">
              <strong>Origin-priority boarding applies:</strong> No seats are currently open from
              this intermediate stop. Seats open once a passenger books from an earlier stop up to
              here, or after the bus departs from the starting station.
            </div>
          )}
        </div>

        <div>
          <h2 className="mb-2 text-base font-semibold">Select outbound seats</h2>
          <SeatMap
            seatsTotal={t.seats_total}
            basePrice={effectiveBasePrice}
            seatConfig={effectiveSeatConfig}
            taken={activeTaken}
            selected={seats}
            onToggle={(n) => setSeats(toggleSeat(seats, n, activeTaken))}
          />
        </div>

        {rt && returnDetailQ.data && (
          <div className="border-t pt-4">
            <h2 className="mb-2 text-base font-semibold">
              Select return seats: {rt.origin} → {rt.destination}
            </h2>
            <SeatMap
              seatsTotal={rt.seats_total}
              basePrice={Number(rt.price)}
              seatConfig={rt.seat_config}
              taken={returnDetailQ.data.taken}
              selected={returnSeats}
              onToggle={(n) => setReturnSeats(toggleSeat(returnSeats, n, returnDetailQ.data!.taken))}
            />
          </div>
        )}

        <form
          className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!user) {
              toast.info("Sign in to finish booking (your selected seats stay kept).");
              onRequireAuth();
              return;
            }
            const f = new FormData(e.currentTarget);
            const leadName = String(f.get("name")).trim();
            const leadPhone = String(f.get("phone")).trim();
            setBusy(true);
            try {
              const res = await bookingsService.bookItinerary({
                outbound: {
                  tripId: t.id,
                  passengerName: leadName,
                  phone: leadPhone,
                  seats,
                  passengers: seats.map((seatNo, idx) => {
                    const bio = seatBios[seatNo] ?? defaultPassengerBio();
                    return {
                      seatNo,
                      name: idx === 0 ? leadName : (bio.name.trim() || leadName),
                      phone: leadPhone,
                      gender: bio.gender,
                      ageRange: bio.ageRange,
                      hasInfant: bio.hasInfant,
                      healthNotes: bio.healthNotes.trim() || undefined,
                    };
                  }),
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
                ...(rt && returnSeats.length > 0
                  ? {
                      returnTrip: {
                        tripId: rt.id,
                        passengerName: leadName,
                        phone: leadPhone,
                        seats: returnSeats,
                        passengers: returnSeats.map((seatNo) => ({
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
              setSeats([]);
              setReturnSeats([]);
              toast.success(
                res.returnTicketCode
                  ? `Booked! Return ref: ${res.returnTicketCode}`
                  : "Booking confirmed!",
              );
              onBooked(res.ticketCode);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Booking failed");
              await detailQ.refetch();
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="text-sm font-bold">
            Seats: {seats.map((n) => formatSeatCode(n, t.seat_config)).join(", ") || "None"} ·{" "}
            {kwacha(total)}
          </p>
          {isEnroute && (
            <p className="text-[11px] font-medium text-primary">
              Segment fare: {quoteQ.data?.pickupStopName ?? "Origin"} →{" "}
              {quoteQ.data?.dropoffStopName ?? "Destination"} ({kwacha(effectiveBasePrice)}/seat)
              {quoteQ.isError && " · Using search fare (live quote unavailable)"}
            </p>
          )}
          <input name="name" required placeholder="Lead passenger full name" className="input" />
          <input name="phone" required minLength={9} type="tel" placeholder="Phone (097...)" className="input" />

          {seats.length > 0 && (
            <div className="space-y-2">
              {seats.map((sNo, idx) => {
                const code = formatSeatCode(sNo, t.seat_config);
                return (
                  <PassengerBioFields
                    key={sNo}
                    seatCode={code}
                    isLead={idx === 0}
                    compact
                    value={seatBios[sNo] ?? defaultPassengerBio()}
                    onChange={(next) => setSeatBios((prev) => ({ ...prev, [sNo]: next }))}
                  />
                );
              })}
            </div>
          )}

          {!isEnroute && pickups.length > 0 && (
            <select name="pickup" required className="input">
              <option value="">Choose pick-up point</option>
              {pickups.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {!isEnroute && drops.length > 0 && (
            <select name="dropoff" required className="input">
              <option value="">Choose drop-off point</option>
              {drops.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}

          <div className="grid grid-cols-2 gap-2">
            {PAYMENT_METHODS.map((m) => (
              <button
                key={m.value}
                type="button"
                onClick={() => setMethod(m.value)}
                className={`rounded-xl border px-2 py-2 text-xs font-semibold ${
                  method === m.value ? "border-accent bg-accent/10" : ""
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          {method === "cash" ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              Cash at boarding seats are reserved for <strong>24 hours</strong>. Pay at the
              operator&apos;s dispatcher booth within 24 hours to generate your QR pass before the
              seat is automatically reclaimed.
            </p>
          ) : (
            <>
              <p className="text-[11px] text-muted-foreground">
                Send {kwacha(total)} to {t.operators?.phone}. Seats are held for 15 min pending
                confirmation.
              </p>
              <input name="ref" required placeholder="Mobile Money transaction ID" className="input" />
            </>
          )}
          <button
            disabled={busy || seats.length === 0 || Boolean(rt && returnSeats.length === 0)}
            className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-50"
          >
            {!user ? "Sign in to confirm booking" : busy ? "Booking…" : `Confirm (${kwacha(total)})`}
          </button>
        </form>
      </section>
    );
  }

  const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
  const tomorrowIso = new Date(Date.now() + 86400_000).toLocaleDateString("en-CA", {
    timeZone: "Africa/Lusaka",
  });

  return (
    <section className="space-y-5">
      {/* Scrollable Victoria Falls Hero Backdrop */}
      <div className="relative -mx-4 -mt-4 overflow-hidden">
        <img
          src={heroFalls}
          alt="Victoria Falls intercity travel across Zambia"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-hero-overlay" />
        <div className="relative px-5 pb-14 pt-6 text-primary-foreground">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-card/90 px-3 py-1 text-[11px] font-bold text-primary">
            <BusFront className="size-3.5" /> Intercity buses across Zambia
          </span>
          <h1 className="mt-3 text-2xl font-semibold leading-tight">
            Book intercity buses across Zambia.
          </h1>
          <p className="mt-1.5 text-xs text-primary-foreground/90">
            Compare operators, pick your exact seat, and pay with Airtel Money, MTN MoMo, Zamtel
            Kwacha, or cash at boarding.
          </p>
        </div>
      </div>

      {/* Floating Search Card */}
      <div className="relative z-10 -mt-10 space-y-2.5 rounded-2xl border bg-card p-4 shadow-md">
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setRoundTrip(false);
                setReturnDate("");
                setPairedReturnId("");
              }}
              className={`rounded-full px-3 py-1 ${
                !roundTrip ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
            >
              One-way
            </button>
            <button
              type="button"
              onClick={() => setRoundTrip(true)}
              className={`rounded-full px-3 py-1 ${
                roundTrip ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
            >
              Round-trip
            </button>
          </div>
          <div className="flex gap-1.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setDate(date === todayIso ? "" : todayIso)}
              className={`rounded-full border px-2.5 py-0.5 ${
                date === todayIso ? "border-accent bg-accent/10 text-accent" : "text-muted-foreground"
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setDate(date === tomorrowIso ? "" : tomorrowIso)}
              className={`rounded-full border px-2.5 py-0.5 ${
                date === tomorrowIso ? "border-accent bg-accent/10 text-accent" : "text-muted-foreground"
              }`}
            >
              Tomorrow
            </button>
          </div>
        </div>

        <datalist id="user-cities">
          {CITIES.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <input
          list="user-cities"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          placeholder="Leaving from"
          className="input"
        />
        <input
          list="user-cities"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          placeholder="Going to"
          className="input"
        />
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input" />
        {roundTrip && (
          <input
            type="date"
            value={returnDate}
            onChange={(e) => setReturnDate(e.target.value)}
            placeholder="Return date"
            className="input"
          />
        )}
        <button
          type="button"
          onClick={() => runSearch()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-2.5 text-sm font-bold text-primary-foreground"
        >
          <Search className="size-4" /> Search buses
        </button>
      </div>

      {/* Quick Explore Shortcuts */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <button
          type="button"
          onClick={onOpenTrips}
          className="flex items-center gap-2 rounded-xl border bg-card p-3 text-left font-semibold"
        >
          <Ticket className="size-4 text-primary" />
          <span>My Offline QR Passes</span>
        </button>
        <button
          type="button"
          onClick={onOpenTrack}
          className="flex items-center gap-2 rounded-xl border bg-card p-3 text-left font-semibold"
        >
          <MapPin className="size-4 text-accent" />
          <span>Track Live Bus GPS</span>
        </button>
      </div>

      {/* Shifting-Color Animated Trip Agent System Explainer */}
      <TripAgentSpotlight />

      {!submittedSearch && (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase text-muted-foreground">Popular routes</p>
          <div className="grid grid-cols-2 gap-2">
            {POPULAR_ROUTES.map(([a, b, dur]) => (
              <button
                key={a + b}
                type="button"
                onClick={() => {
                  setFrom(a);
                  setTo(b);
                  runSearch({ from: a, to: b });
                }}
                className="rounded-xl border bg-card p-3 text-left text-xs transition hover:border-accent"
              >
                <p className="font-bold">
                  {a} → {b}
                </p>
                <p className="text-muted-foreground">~{dur}</p>
              </button>
            ))}
          </div>
          <p className="pt-1 text-center text-[11px] text-muted-foreground">
            Search your route or tap a popular corridor above to view available departures.
          </p>
        </div>
      )}

      {roundTrip && returnDate && (returnSearchQ.data ?? []).length > 0 && (
        <select
          value={pairedReturnId}
          onChange={(e) => setPairedReturnId(e.target.value)}
          className="input"
        >
          <option value="">Optional: pair a return departure</option>
          {(returnSearchQ.data ?? []).map((rt) => (
            <option key={rt.id} value={rt.id}>
              {rt.operator_name} · {time(rt.depart_at)} · {kwacha(rt.price)}
            </option>
          ))}
        </select>
      )}

      {submittedSearch && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <p className="font-semibold text-muted-foreground">
              {searchQ.isFetching
                ? "Searching buses…"
                : searchQ.data?.total
                  ? `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(
                      page * PAGE_SIZE,
                      searchQ.data.total,
                    )} of ${searchQ.data.total} bus${searchQ.data.total === 1 ? "" : "es"}`
                  : "No buses match your search."}
            </p>
            <button
              type="button"
              onClick={() => {
                setSubmittedSearch(null);
                setPage(1);
                setFrom("");
                setTo("");
                setDate("");
              }}
              className="font-semibold text-primary underline"
            >
              Clear search
            </button>
          </div>

          {(searchQ.data?.trips ?? []).map((t: SearchTrip) => (
            <article key={t.id} className="rounded-2xl border bg-card p-4 shadow-sm">
              <div className="flex flex-wrap items-center gap-1.5">
                {t.operator_logo_url && (
                  <img
                    src={t.operator_logo_url}
                    alt={`${t.operator_name} logo`}
                    className="size-7 rounded-lg border bg-white object-contain p-0.5"
                  />
                )}
                <span className="inline-flex items-center gap-1 font-display text-base font-semibold">
                  {t.operator_name}
                  {t.operator_approved && <VerifiedBadge size="xs" />}
                </span>
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-bold">
                  {t.bus_type}
                </span>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold">
                  {t.service_mode === "enroute_segmented"
                    ? `Enroute · ${t.stops_count ?? 2} stops`
                    : "Direct Express"}
                </span>
                {t.rating_avg !== null && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                    <Star className="size-3 fill-amber-500 text-amber-500" /> {t.rating_avg}
                  </span>
                )}
                {t.on_time_pct !== null && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    <ShieldCheck className="size-3" /> {t.on_time_pct}%
                  </span>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between">
                <div>
                  <p className="font-bold">
                    {time(t.depart_at)} → {time(t.eta_at)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t.origin} → {t.destination} · {day(t.depart_at)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-bold text-accent">{kwacha(t.segment_price ?? t.price)}</p>
                  <p className="text-[11px] text-muted-foreground">{t.seats_left} left</p>
                </div>
              </div>
              {t.matched_pickup_name &&
                t.matched_dropoff_name &&
                (t.matched_pickup_name !== t.origin || t.matched_dropoff_name !== t.destination) && (
                  <p className="mt-1 text-[11px] font-semibold text-primary">
                    Segment: {t.matched_pickup_name} → {t.matched_dropoff_name}
                  </p>
                )}
              {t.amenities?.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {t.amenities.map((a) => (
                    <span key={a} className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                      {a}
                    </span>
                  ))}
                </div>
              )}
              {(t.driver_name || t.is_permanent) && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                  {t.driver_name && (
                    <span className="inline-flex items-center gap-1 rounded bg-secondary/70 px-1.5 py-0.5 font-medium text-foreground">
                      <UserCheck className="size-3 text-primary" /> Driver: {t.driver_name}
                    </span>
                  )}
                  {t.is_permanent && (
                    <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
                      <Repeat className="size-3" /> Weekly route
                    </span>
                  )}
                </div>
              )}
              <button
                type="button"
                disabled={t.seats_left <= 0}
                onClick={() => {
                  setPickupSeq(t.matched_pickup_seq);
                  setDropoffSeq(t.matched_dropoff_seq);
                  setSelectedSegmentPrice(t.segment_price ?? t.price);
                  setSelectedSegmentLabel({
                    origin: t.matched_pickup_name || t.origin,
                    destination: t.matched_dropoff_name || t.destination,
                  });
                  setSeats([]);
                  setSeatBios({});
                  onSelectTrip(t.id, pairedReturnId || null);
                }}
                className="mt-3 w-full rounded-xl bg-primary py-2.5 text-xs font-bold text-primary-foreground disabled:opacity-50"
              >
                {t.seats_left <= 0 ? "Sold out" : "Select seats"}
              </button>
            </article>
          ))}

          {searchQ.data && searchQ.data.total > PAGE_SIZE && (
            <div className="flex items-center justify-between gap-2 pt-2 text-xs">
              <button
                type="button"
                disabled={page <= 1 || searchQ.isFetching}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-xl border bg-card px-3.5 py-2 font-semibold disabled:opacity-40"
              >
                ← Previous
              </button>
              <span className="font-semibold text-muted-foreground">
                Page {page} of {Math.max(1, Math.ceil(searchQ.data.total / PAGE_SIZE))}
              </span>
              <button
                type="button"
                disabled={!searchQ.data.hasMore || searchQ.isFetching}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-xl border bg-card px-3.5 py-2 font-semibold disabled:opacity-40"
              >
                Next →
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function MyTripsTab({
  selectedCode,
  onSelectCode,
  onNeedAuth,
  onFindBuses,
}: {
  selectedCode: string | null;
  onSelectCode: (code: string | null) => void;
  onNeedAuth: () => void;
  onFindBuses: () => void;
}) {
  const { user } = useSession();
  const qc = useQueryClient();
  const [groupTab, setGroupTab] = useState<TripGroup>("upcoming");

  const myQ = useQuery({
    queryKey: ["user-my-trips", user?.id],
    enabled: Boolean(user),
    queryFn: () => bookingsService.getMyTrips(0),
  });

  const ticketQ = useQuery({
    queryKey: ["user-ticket", selectedCode, user?.id],
    enabled: Boolean(user && selectedCode),
    refetchInterval: 30_000,
    queryFn: () => bookingsService.getTicket(selectedCode!),
  });

  if (!user) {
    return (
      <div className="rounded-2xl border bg-card p-6 text-center">
        <p className="font-semibold">Sign in to view your trips & offline tickets</p>
        <button
          type="button"
          onClick={onNeedAuth}
          className="mt-4 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground"
        >
          Sign in
        </button>
      </div>
    );
  }

  if (selectedCode && ticketQ.data) {
    const t = ticketQ.data;
    const eta = new Date(new Date(t.eta_at).getTime() + t.delay_minutes * 60000).toISOString();
    return (
      <section className="space-y-4">
        <button
          type="button"
          onClick={() => onSelectCode(null)}
          className="text-xs font-semibold text-primary underline"
        >
          ← Back to My Trips
        </button>

        {t.status === "cancelled" ? (
          <div className="overflow-hidden rounded-2xl border border-destructive/40 bg-card shadow-sm">
            <div className="bg-destructive p-4 text-destructive-foreground">
              <p className="text-[11px] font-bold uppercase tracking-wider opacity-90">Cancelled Booking</p>
              <p className="font-display text-3xl tracking-widest">{t.ticket_code}</p>
              <p className="mt-1 text-xs opacity-90">
                {t.operator_name} · {t.bus_type}
              </p>
            </div>
            <div className="space-y-2 p-4 text-xs">
              <p className="font-bold text-destructive">
                This ticket has been cancelled and is no longer valid for boarding or live tracking.
              </p>
              <p className="text-muted-foreground">
                {t.pickup && t.dropoff ? `${t.pickup} → ${t.dropoff}` : `${t.origin} → ${t.destination}`} ·{" "}
                {day(t.depart_at)} {time(t.depart_at)} · Seats{" "}
                {t.seat_codes?.join(", ") || t.seat_numbers.join(", ")}
              </p>
            </div>
          </div>
        ) : t.payment_status === "paid" ? (
          t.booking?.passenger_tickets.map((pt) => (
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
                total: pt.unit_price ?? (t.seats > 0 ? Number((t.total / t.seats).toFixed(2)) : t.total),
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
          ))
        ) : (
          <div className="overflow-hidden rounded-2xl bg-card shadow-sm border">
            <div className="bg-primary p-4 text-primary-foreground">
              <p className="text-[11px] uppercase opacity-80">Ticket code</p>
              <p className="font-display text-3xl tracking-widest">{t.ticket_code}</p>
              <p className="mt-1 text-xs opacity-90">
                {t.operator_name} · {t.bus_type}
              </p>
            </div>
            <div className="p-4 text-xs space-y-2">
              <p className="font-semibold">
                {t.origin} → {t.destination} · {liveLabel(t.live_status)}
              </p>
              <p className="text-muted-foreground">
                {day(t.depart_at)} {time(t.depart_at)} · Seats{" "}
                {t.seat_codes?.join(", ") || t.seat_numbers.join(", ")} ·{" "}
                {paymentLabel(t.payment_method)} ({t.payment_status})
              </p>
              <p className="rounded-lg bg-secondary p-2.5 text-[11px]">
                Show this code at the Dispatcher desk to pay and generate your QR pass (you can pay before trip day too).
              </p>
            </div>
          </div>
        )}

        {t.booking?.id &&
          t.status === "booked" &&
          t.live_status !== "departed" &&
          t.live_status !== "arrived" && (
            <button
              type="button"
              onClick={async () => {
                if (!window.confirm(`Cancel booking ${t.ticket_code}? Your seats will be released.`)) {
                  return;
                }
                try {
                  await bookingsService.cancelBooking(t.booking!.id);
                  toast.success("Booking cancelled and seats released.");
                  qc.invalidateQueries({ queryKey: ["user-my-trips"] });
                  qc.invalidateQueries({ queryKey: ["user-ticket", selectedCode] });
                  onSelectCode(null);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not cancel booking");
                }
              }}
              className="w-full rounded-xl border border-destructive/40 py-2.5 text-xs font-bold text-destructive"
            >
              Cancel Booking
            </button>
          )}

        {t.status !== "cancelled" && t.booking?.trips && <TripTracking trip={t.booking.trips} />}
      </section>
    );
  }

  const all = myQ.data ?? [];
  const list = all.filter(
    (b) =>
      tripGroup(
        b.status,
        b.trips.status,
        new Date(new Date(b.trips.eta_at).getTime() + b.trips.delay_minutes * 60000).toISOString(),
        b.trips.live_status,
      ) === groupTab,
  );

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">My Trips</h1>
      <div className="flex gap-1.5 border-b pb-2 text-xs font-bold">
        {(["upcoming", "completed", "cancelled"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setGroupTab(k)}
            className={`rounded-full px-3 py-1.5 capitalize ${
              groupTab === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            }`}
          >
            {k}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <div className="py-10 text-center text-sm text-muted-foreground">
          <p>No {groupTab} trips.</p>
          <button
            type="button"
            onClick={onFindBuses}
            className="mt-3 inline-flex items-center gap-1 font-semibold text-primary underline"
          >
            Find buses <ArrowRight className="size-3.5" />
          </button>
        </div>
      ) : (
        list.map((b) => {
          const isCancelled = b.status === "cancelled" || b.trips.status === "cancelled";
          const routeOrigin = b.pickup?.name || b.trips.origin;
          const routeDest = b.dropoff?.name || b.trips.destination;
          return (
            <article
              key={b.id}
              className={`rounded-2xl border bg-card p-4 space-y-2 ${
                isCancelled ? "border-destructive/40 bg-destructive/5" : ""
              }`}
            >
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <BusFront className="size-3.5" /> {b.trips.operators?.name}
                </span>
                {isCancelled ? (
                  <span className="rounded-full bg-destructive px-2.5 py-0.5 text-[10px] font-bold uppercase text-destructive-foreground">
                    Cancelled
                  </span>
                ) : (
                  <span>{b.payment_status}</span>
                )}
              </div>
              <p className="font-bold">
                {routeOrigin} → {routeDest}
              </p>
              <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <CalendarDays className="size-3.5" /> {day(b.trips.depart_at)}{" "}
                {time(b.trips.depart_at)}
              </p>
              <p className="text-xs">
                Seats <strong>{b.seat_codes?.join(", ") || b.seat_numbers.join(", ")}</strong> · Ref{" "}
                <strong>{b.ticket_code}</strong> · {kwacha(b.total)}
              </p>
              {isCancelled ? (
                <p className="rounded-lg bg-destructive/10 px-3 py-1.5 text-[11px] font-semibold text-destructive">
                  Cancelled · Seats released (read-only)
                </p>
              ) : (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onSelectCode(b.ticket_code)}
                    className="inline-flex items-center gap-1 rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-primary-foreground"
                  >
                    <MapPin className="size-3.5" /> Ticket &amp; Live Track
                  </button>
                  {groupTab === "upcoming" &&
                    b.status === "booked" &&
                    b.trips.live_status !== "departed" &&
                    b.trips.live_status !== "arrived" && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!window.confirm(`Cancel booking ${b.ticket_code}? Your seats will be released.`)) {
                            return;
                          }
                          try {
                            await bookingsService.cancelBooking(b.id);
                            toast.success("Booking cancelled and seats released.");
                            qc.invalidateQueries({ queryKey: ["user-my-trips"] });
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : "Could not cancel booking");
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-destructive/40 px-3 py-2 text-xs font-semibold text-destructive"
                      >
                        Cancel Trip
                      </button>
                    )}
                  {groupTab === "completed" && !b.my_rating && (
                    <button
                      type="button"
                      onClick={async () => {
                        await bookingsService.rateBooking(b.id, { rating: 5, comment: "" });
                        toast.success("Thanks for rating 5★!");
                        qc.invalidateQueries({ queryKey: ["user-my-trips"] });
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-semibold"
                    >
                      <Star className="size-3.5" /> Rate 5★
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })
      )}
    </section>
  );
}

function TrackTicketTab({
  onOpenTicket,
  onNeedAuth,
}: {
  onOpenTicket: (code: string) => void;
  onNeedAuth: () => void;
}) {
  const { user } = useSession();
  const [mode, setMode] = useState<"ticket" | "parcels">("ticket");
  const [code, setCode] = useState("");
  const [selectedParcelCode, setSelectedParcelCode] = useState<string | null>(null);

  const myParcelsQ = useQuery({
    queryKey: ["my-parcels", user?.id],
    enabled: Boolean(user && mode === "parcels"),
    refetchInterval: 30_000,
    queryFn: () => parcelsService.getMine(),
  });

  const notifQ = useQuery({
    queryKey: ["my-parcel-notifs", user?.id],
    enabled: Boolean(user && mode === "parcels"),
    refetchInterval: 20_000,
    queryFn: () => parcelsService.getNotifications(),
  });

  const unreadNotifs = (notifQ.data ?? []).filter((n) => !n.read_at);

  const activeParcel = (myParcelsQ.data ?? []).find(
    (d) => d.parcel.tracking_code === selectedParcelCode,
  );

  return (
    <section className="space-y-4">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setMode("ticket")}
          className={`flex-1 rounded-xl border py-2 text-xs font-bold ${
            mode === "ticket" ? "border-primary bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          Bus Ticket
        </button>
        <button
          type="button"
          onClick={() => setMode("parcels")}
          className={`flex-1 rounded-xl border py-2 text-xs font-bold ${
            mode === "parcels" ? "border-primary bg-primary text-primary-foreground" : "bg-card"
          }`}
        >
          <Package className="mr-1 inline size-3.5" /> Parcels
        </button>
      </div>

      {mode === "ticket" ? (
        <>
          <h1 className="text-2xl font-semibold">Track your bus</h1>
          <p className="text-sm text-muted-foreground">
            Enter your ticket code to view live GPS location, ETA, and digital boarding QR.
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!user) {
                toast.info("Sign in with the booking account to view private tickets.");
                onNeedAuth();
                return;
              }
              onOpenTicket(code.trim().toUpperCase());
            }}
          >
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. 4F9A2C1B"
              className="input uppercase"
            />
            <button className="rounded-xl bg-accent px-5 font-bold text-accent-foreground">
              Track
            </button>
          </form>
        </>
      ) : !user ? (
        <div className="space-y-3 rounded-2xl border bg-card p-5 text-center text-xs">
          <Package className="mx-auto size-8 text-primary" />
          <p className="font-semibold">Sign in to view your parcels automatically</p>
          <p className="text-muted-foreground">
            Parcels sent to or from your phone number or email appear here with live bus GPS &amp;
            timeline updates.
          </p>
          <button
            type="button"
            onClick={onNeedAuth}
            className="w-full rounded-xl bg-primary py-2.5 font-bold text-primary-foreground"
          >
            Sign in
          </button>
        </div>
      ) : activeParcel ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setSelectedParcelCode(null)}
            className="text-xs font-semibold text-primary underline"
          >
            ← Back to my parcels
          </button>
          <div className="rounded-2xl border bg-card p-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-lg font-bold text-primary">
                  {activeParcel.parcel.tracking_code}
                </p>
                <p className="text-xs font-semibold">
                  {activeParcel.parcel.origin_terminal} → {activeParcel.parcel.destination_terminal}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {activeParcel.parcel.operator_name} · {activeParcel.parcel.bus_name || activeParcel.parcel.bus_type} ·{" "}
                  {activeParcel.parcel.weight_kg} kg
                </p>
              </div>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                {activeParcel.parcel.status.replace(/_/g, " ")}
              </span>
            </div>
            {activeParcel.parcel.payment_model === "receiver_pays" &&
              activeParcel.parcel.payment_status === "unpaid" && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Cash on delivery due at pickup:{" "}
                  <strong>{kwacha(activeParcel.parcel.cod_amount ?? activeParcel.parcel.fee_amount)}</strong>
                </p>
              )}
          </div>

          <ParcelLiveMap
            status={activeParcel.parcel.status}
            lat={activeParcel.parcel.gps_latitude ?? null}
            lon={activeParcel.parcel.gps_longitude ?? null}
            gpsUpdatedAt={activeParcel.parcel.gps_updated_at ?? null}
            speedKmh={activeParcel.parcel.telemetry_speed_kmh ?? null}
            heading={activeParcel.parcel.telemetry_heading ?? null}
            liveStatus={activeParcel.parcel.trip_live_status ?? "on_time"}
            etaAt={activeParcel.parcel.eta_at ?? null}
            delayMinutes={activeParcel.parcel.delay_minutes ?? 0}
          />

          <div className="rounded-2xl border bg-card p-4">
            <p className="mb-3 text-xs font-bold uppercase text-muted-foreground">
              Delivery Progress
            </p>
            <ParcelTimeline status={activeParcel.parcel.status} events={activeParcel.timeline} />
          </div>
        </div>
      ) : (
        <div className="space-y-3 text-xs">
          {unreadNotifs.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-primary/30 bg-primary/5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 font-bold text-primary">
                  <Bell className="size-3.5" /> Updates &amp; Pickup OTP ({unreadNotifs.length})
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    await parcelsService.markAllNotificationsRead().catch(() => {});
                    notifQ.refetch();
                  }}
                  className="text-[10px] font-semibold text-primary underline"
                >
                  Mark all read
                </button>
              </div>
              {unreadNotifs.slice(0, 5).map((n) => (
                <div key={n.id} className="rounded-xl border bg-card p-2.5">
                  <p className="font-bold text-foreground">{n.title}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{n.body}</p>
                  {typeof n.meta?.["otp"] === "string" && (
                    <p className="mt-1.5 inline-block rounded-lg bg-emerald-100 px-2.5 py-1 font-mono text-sm font-extrabold tracking-widest text-emerald-900">
                      OTP: {n.meta["otp"]}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          <h1 className="text-xl font-semibold">My Parcels</h1>
          {myParcelsQ.isLoading && (
            <p className="rounded-xl border bg-card p-4 text-muted-foreground">Loading parcels…</p>
          )}
          {!myParcelsQ.isLoading && (myParcelsQ.data ?? []).length === 0 && (
            <p className="rounded-xl border bg-card p-5 text-center text-muted-foreground">
              No parcels linked to your phone number or email yet.
            </p>
          )}
          {(myParcelsQ.data ?? []).map((item) => (
            <button
              key={item.parcel.id}
              type="button"
              onClick={() => setSelectedParcelCode(item.parcel.tracking_code)}
              className="w-full rounded-xl border bg-card p-3.5 text-left transition hover:border-primary"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-sm font-bold text-primary">
                  {item.parcel.tracking_code}
                </p>
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase">
                  {item.parcel.status.replace(/_/g, " ")}
                </span>
              </div>
              <p className="mt-1 font-semibold">
                {item.parcel.origin_terminal} → {item.parcel.destination_terminal}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {item.parcel.operator_name} · {item.parcel.weight_kg} kg
              </p>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function AccountTab({
  onAuthenticated,
  onOpenTrips,
  onOpenTrack,
}: {
  onAuthenticated: () => void;
  onOpenTrips: () => void;
  onOpenTrack: () => void;
}) {
  const { user } = useSession();
  const qc = useQueryClient();

  if (user) {
    return (
      <section className="space-y-4">
        <div className="grid grid-cols-2 gap-2 text-xs">
          <button
            type="button"
            onClick={onOpenTrips}
            className="flex items-center gap-2 rounded-xl border bg-card p-3 font-semibold"
          >
            <Ticket className="size-4 text-primary" /> My Offline QR Trips
          </button>
          <button
            type="button"
            onClick={onOpenTrack}
            className="flex items-center gap-2 rounded-xl border bg-card p-3 font-semibold"
          >
            <MapPin className="size-4 text-accent" /> Track Bus Ticket
          </button>
        </div>
        <ProfilePanel
          roleLabel="TRAVELLER"
          subtitle="Keep your first name, phone number, email, and password up to date."
          onUpdated={() => qc.invalidateQueries()}
        />
      </section>
    );
  }

  return (
    <AuthPanel
      title="Your Trip Agent account"
      subtitle="Sign in with phone or email to book seats and carry offline QR passes."
      allowSignup
      onAuthenticated={onAuthenticated}
    />
  );
}

const SPOTLIGHT_SLIDES = [
  {
    bg: "from-emerald-900 via-emerald-800 to-teal-700",
    tag: "Seat Selection",
    title: "Choose your exact seat on live coach maps",
    body: "Green means available, red means booked — lock window or aisle seats in seconds with zero double-booking.",
  },
  {
    bg: "from-amber-800 via-orange-700 to-amber-600",
    tag: "Flexible Payments",
    title: "Pay with Airtel Money, MTN MoMo, Zamtel or Cash",
    body: "Reserve seamlessly online or pay on boarding at your chosen terminus across Zambia.",
  },
  {
    bg: "from-teal-900 via-cyan-800 to-emerald-800",
    tag: "Offline Ready",
    title: "Carry encrypted QR tickets even without data",
    body: "Every confirmed pass saves locally so conductors can scan your boarding QR right at the coach door.",
  },
  {
    bg: "from-slate-900 via-emerald-900 to-teal-800",
    tag: "Live GPS Tracking",
    title: "Follow real driver GPS & ETA to your stop",
    body: "See verified bus location updates directly on your trip pass before heading to the station.",
  },
] as const;

function TripAgentSpotlight() {
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setIdx((i) => (i + 1) % SPOTLIGHT_SLIDES.length);
    }, 4500);
    return () => clearInterval(timer);
  }, []);

  const slide = SPOTLIGHT_SLIDES[idx] ?? SPOTLIGHT_SLIDES[0];

  return (
    <div
      className={`rounded-2xl bg-gradient-to-br ${slide.bg} p-4 text-white shadow-sm transition-all duration-700`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide">
          <Sparkles className="size-3" /> {slide.tag}
        </span>
        <div className="flex gap-1.5">
          {SPOTLIGHT_SLIDES.map((s, i) => (
            <button
              key={s.tag}
              type="button"
              aria-label={`Show ${s.tag}`}
              onClick={() => setIdx(i)}
              className={`h-1.5 rounded-full transition-all ${
                i === idx ? "w-5 bg-white" : "w-1.5 bg-white/40"
              }`}
            />
          ))}
        </div>
      </div>
      <p className="mt-2.5 font-display text-base font-semibold leading-snug">{slide.title}</p>
      <p className="mt-1 text-xs text-white/90">{slide.body}</p>
    </div>
  );
}
