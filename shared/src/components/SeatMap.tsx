import {
  formatSeatCode,
  kwacha,
  rowLetter,
  seatTierForSeatNo,
  type SeatMapConfig,
} from "../lib/bus";

export interface SeatMapProps {
  seatsTotal: number;
  basePrice: number;
  seatConfig?: SeatMapConfig | null;
  taken: number[];
  selected: number[];
  onToggle: (seatNo: number) => void;
  disabled?: boolean;
}

export function SeatMap({
  seatsTotal,
  basePrice,
  seatConfig: rawSeatConfig,
  taken,
  selected,
  onToggle,
  disabled = false,
}: SeatMapProps) {
  let parsedCfg: unknown = rawSeatConfig;
  for (let i = 0; i < 3 && typeof parsedCfg === "string"; i++) {
    try {
      parsedCfg = JSON.parse(parsedCfg);
    } catch {
      parsedCfg = null;
      break;
    }
  }
  const seatConfig =
    parsedCfg && typeof parsedCfg === "object" && !Array.isArray(parsedCfg)
      ? (parsedCfg as SeatMapConfig)
      : null;

  const leftCols = Math.max(1, seatConfig?.leftCols ?? 2);
  const rightCols = Math.max(1, seatConfig?.rightCols ?? 2);
  const colsPerRow = leftCols + rightCols;
  const totalRows = Math.ceil(seatsTotal / colsPerRow);
  const tiers = Array.isArray(seatConfig?.tiers) ? seatConfig.tiers : [];

  return (
    <div className="space-y-4">
      {/* Visual Legend */}
      <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-4 rounded border-2 border-emerald-600 bg-emerald-50" />
          Available
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-4 rounded border-2 border-primary bg-primary" />
          Selected
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-4 rounded border-2 border-red-400 bg-red-100" />
          Booked / Unavailable
        </span>
      </div>

      {/* Tier Pricing Key */}
      {tiers.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {tiers.map((t) => (
            <span
              key={t.id}
              className="rounded-full border bg-secondary px-2.5 py-1 font-semibold text-secondary-foreground"
            >
              {t.name}: {kwacha(t.price && t.price > 0 ? t.price : basePrice)}
              {t.rows.length > 0 ? ` (Rows ${t.rows.join(", ")})` : ""}
            </span>
          ))}
        </div>
      )}

      {/* Bus Deck Grid with Row Letters & Column Numbers */}
      <div className="w-fit max-w-full overflow-x-auto rounded-xl border bg-card p-4">
        <p className="mb-3 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Front · Driver
        </p>

        {/* Column Header */}
        <div
          className="mb-2 grid items-center gap-2 text-center text-[11px] font-bold text-muted-foreground"
          style={{
            gridTemplateColumns: `24px repeat(${leftCols}, minmax(40px, 1fr)) 20px repeat(${rightCols}, minmax(40px, 1fr))`,
          }}
        >
          <span />
          {Array.from({ length: leftCols }, (_, c) => (
            <span key={`cl-${c}`}>{c + 1}</span>
          ))}
          <span className="text-[10px]">Aisle</span>
          {Array.from({ length: rightCols }, (_, c) => (
            <span key={`cr-${c}`}>{leftCols + c + 1}</span>
          ))}
        </div>

        {/* Rows */}
        <div className="space-y-2">
          {Array.from({ length: totalRows }, (_, r) => {
            const letter = rowLetter(r);
            return (
              <div
                key={letter}
                className="grid items-center gap-2"
                style={{
                  gridTemplateColumns: `24px repeat(${leftCols}, minmax(40px, 1fr)) 20px repeat(${rightCols}, minmax(40px, 1fr))`,
                }}
              >
                <span className="text-center text-xs font-bold text-muted-foreground">
                  {letter}
                </span>

                {Array.from({ length: colsPerRow }, (_, c) => {
                  const seatNo = r * colsPerRow + c + 1;
                  const gridCol = c < leftCols ? c + 2 : c + 3;

                  if (seatNo > seatsTotal) {
                    return (
                      <span
                        key={`empty-${r}-${c}`}
                        style={{ gridColumnStart: gridCol }}
                        className="h-10"
                      />
                    );
                  }

                  const code = formatSeatCode(seatNo, seatConfig);
                  const tier = seatTierForSeatNo(seatNo, basePrice, seatConfig);
                  const unavailable = taken.includes(seatNo);
                  const active = selected.includes(seatNo);

                  return (
                    <button
                      key={seatNo}
                      type="button"
                      style={{ gridColumnStart: gridCol }}
                      aria-label={`Seat ${code} (${tier.name} ${kwacha(tier.price)})`}
                      aria-pressed={active}
                      disabled={disabled || unavailable}
                      onClick={() => onToggle(seatNo)}
                      title={`${code} · ${tier.name} · ${kwacha(tier.price)}`}
                      className={`flex h-10 w-full flex-col items-center justify-center rounded-md border text-xs font-bold transition ${
                        unavailable
                          ? "cursor-not-allowed border-red-400 bg-red-100 text-red-700"
                          : active
                            ? "border-primary bg-primary text-primary-foreground ring-2 ring-accent"
                            : "border-emerald-600 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                      }`}
                    >
                      <span>{code}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
