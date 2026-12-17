import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { CITIES } from "@/lib/bus";
import { Button } from "@/components/ui/button";

function lusakaDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return d.toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
}

/** Primary bus search widget: from/to with swap, one-way/round-trip, date with quick chips. */
export function BusSearch({
  initial,
  compact = false,
}: {
  initial?: { from: string; to: string; date: string; returnDate?: string };
  compact?: boolean;
}) {
  const navigate = useNavigate();
  const [from, setFrom] = useState(initial?.from ?? "");
  const [to, setTo] = useState(initial?.to ?? "");
  const [date, setDate] = useState(initial?.date || lusakaDate());
  const [roundTrip, setRoundTrip] = useState(Boolean(initial?.returnDate));
  const [returnDate, setReturnDate] = useState(initial?.returnDate ?? "");
  const today = lusakaDate();
  const tomorrow = lusakaDate(1);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        navigate({
          to: "/buses",
          search: {
            from,
            to,
            date,
            ...(roundTrip && returnDate ? { returnDate } : {}),
          },
        });
      }}
      className={`rounded-2xl bg-card text-card-foreground ${
        compact ? "p-3 shadow-sm" : "p-4 shadow-elevated md:p-6"
      }`}
    >
      <datalist id="cities">
        {CITIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <div className="mb-3 flex flex-wrap gap-2 text-xs font-bold">
        <button
          type="button"
          onClick={() => {
            setRoundTrip(false);
            setReturnDate("");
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

      <div
        className={`grid gap-3 ${
          roundTrip
            ? "md:grid-cols-[1fr_auto_1fr_1fr_1fr_auto]"
            : "md:grid-cols-[1fr_auto_1fr_1fr_auto]"
        } md:items-end`}
      >
        <Field label="From">
          <input
            aria-label="From"
            list="cities"
            required
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder="Leaving from"
            className="input text-base font-semibold"
          />
        </Field>
        <Button
          variant="outline"
          type="button"
          aria-label="Swap cities"
          onClick={() => {
            setFrom(to);
            setTo(from);
          }}
          className="mx-auto -my-2 flex h-10 w-10 items-center justify-center rounded-full border bg-background text-lg md:my-0 md:mb-1"
        >
          ⇄
        </Button>
        <Field label="To">
          <input
            aria-label="To"
            list="cities"
            required
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="Going to"
            className="input text-base font-semibold"
          />
        </Field>
        <Field label="Travel date">
          <input
            aria-label="Travel date"
            type="date"
            min={today}
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="input text-base font-semibold"
          />
        </Field>
        {roundTrip && (
          <Field label="Return date">
            <input
              aria-label="Return date"
              type="date"
              min={date || today}
              required={roundTrip}
              value={returnDate}
              onChange={(e) => setReturnDate(e.target.value)}
              className="input text-base font-semibold"
            />
          </Field>
        )}
        <Button
          type="submit"
          className="h-12 rounded-xl bg-accent px-8 text-base font-bold text-accent-foreground"
        >
          Search buses
        </Button>
      </div>

      {!compact && (
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          {[
            ["Today", today],
            ["Tomorrow", tomorrow],
          ].map(([l, v]) => (
            <Button
              variant="outline"
              type="button"
              key={l}
              onClick={() => {
                if (v) setDate(v);
              }}
              className={`rounded-full border px-3 py-1 font-semibold ${
                date === v ? "border-accent bg-accent/10 text-accent" : "text-muted-foreground"
              }`}
            >
              {l}
            </Button>
          ))}
        </div>
      )}
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
      {label}
      {children}
    </label>
  );
}
