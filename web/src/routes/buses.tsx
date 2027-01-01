// UPDATE
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  BusFront,
  Download,
  FileSpreadsheet,
  Gauge,
  MapPin,
  Navigation,
  Plus,
  Repeat,
  ShieldCheck,
  Star,
  Upload,
  UserCheck,
  Wrench,
  X,
} from "lucide-react";
import { BusSearch } from "@/components/bus-search";
import { VerifiedBadge } from "@shared/components/VerifiedBadge";
import { useSession } from "@/hooks/use-session";
import { operatorService } from "@/services/operator.service";
import { tripsService, type SearchTrip } from "@/services/trips.service";
import { day, duration, kwacha, liveLabel, lusakaHour, time, BUS_TYPES } from "@/lib/bus";

type Search = { from: string; to: string; date: string; returnDate?: string };

export const Route = createFileRoute("/buses")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    from: typeof s["from"] === "string" ? s["from"] : "",
    to: typeof s["to"] === "string" ? s["to"] : "",
    date: typeof s["date"] === "string" ? s["date"] : "",
    ...(typeof s["returnDate"] === "string" && s["returnDate"]
      ? { returnDate: s["returnDate"] }
      : {}),
  }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Search buses — Trip Agent" },
      {
        name: "description",
        content: "Compare intercity bus departures, arrival times, prices and seats left across Zambia.",
      },
      { property: "og:title", content: "Search buses — Trip Agent" },
      { property: "og:description", content: "Compare intercity buses across Zambia." },
    ],
  }),
  component: Buses,
});

const SLOTS = [
  { key: "morning", label: "Before 12:00", test: (h: number) => h < 12 },
  { key: "afternoon", label: "12:00 – 18:00", test: (h: number) => h >= 12 && h < 18 },
  { key: "night", label: "After 18:00", test: (h: number) => h >= 18 },
];

function Buses() {
  const { user } = useSession();
  const isOperatorPortal = user?.operatorRole === "owner";
  const isCrewRole =
    user?.operatorRole === "dispatcher" ||
    user?.operatorRole === "driver" ||
    user?.operatorRole === "conductor";
  const [showPublicSearch, setShowPublicSearch] = useState(false);

  if (isCrewRole) {
    return (
      <main className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold">Crew App Account ({user?.operatorRole})</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Dispatcher, Driver, and Conductor accounts are restricted to the{" "}
          <strong>Trip Agent Crew App</strong>. Please sign out here and sign in on the Crew App.
        </p>
      </main>
    );
  }

  if (isOperatorPortal && !showPublicSearch) {
    return <OperatorFleetView onTogglePublic={() => setShowPublicSearch(true)} />;
  }

  return (
    <TravellerBusSearch
      {...(isOperatorPortal ? { onBackToFleet: () => setShowPublicSearch(false) } : {})}
    />
  );
}

function OperatorFleetView({ onTogglePublic }: { onTogglePublic: () => void }) {
  const qc = useQueryClient();
  const [subTab, setSubTab] = useState<"matrix" | "onboard" | "maintenance" | "reports">("matrix");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [terminalFilter, setTerminalFilter] = useState<string>("");
  const [reportStart, setReportStart] = useState(() => {
    const d = new Date(Date.now() - 6 * 86400_000);
    return d.toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
  });

  // Manual bus form state
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [plate, setPlate] = useState("");
  const [makeModel, setMakeModel] = useState("");
  const [year, setYear] = useState("");
  const [seats, setSeats] = useState("");
  const [layoutCode, setLayoutCode] = useState<"2x2" | "2x1" | "3x2" | "1x1">("2x2");
  const [odoKm, setOdoKm] = useState("");
  const [engineHours, setEngineHours] = useState("");
  const [svcInterval, setSvcInterval] = useState("");
  const [insIssued, setInsIssued] = useState("");
  const [insExp, setInsExp] = useState("");
  const [roadTaxIssued, setRoadTaxIssued] = useState("");
  const [roadTaxExp, setRoadTaxExp] = useState("");
  const [fitIssued, setFitIssued] = useState("");
  const [fitExp, setFitExp] = useState("");
  const [notes, setNotes] = useState("");

  function formatComplianceDate(raw: string | null | undefined): string {
    if (!raw) return "";
    const match = String(raw).match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1]!;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return String(raw);
    return d.toISOString().slice(0, 10);
  }

  function resetBusForm() {
    setEditingVehicleId(null);
    setPlate("");
    setMakeModel("");
    setYear("");
    setSeats("");
    setLayoutCode("2x2");
    setOdoKm("");
    setEngineHours("");
    setSvcInterval("");
    setInsIssued("");
    setInsExp("");
    setRoadTaxIssued("");
    setRoadTaxExp("");
    setFitIssued("");
    setFitExp("");
    setNotes("");
  }

  function startEditBus(v: import("@/services/operator.service").FmsVehicle) {
    setEditingVehicleId(v.id);
    setPlate(v.registration_no);
    setMakeModel(v.make_model || v.bus_type);
    setYear(v.year_of_manufacture ? String(v.year_of_manufacture) : "");
    setSeats(String(v.seats_total));
    setLayoutCode(
      (["2x2", "2x1", "3x2", "1x1"].includes(v.seat_layout) ? v.seat_layout : "2x2") as
        | "2x2"
        | "2x1"
        | "3x2"
        | "1x1",
    );
    setOdoKm(String(v.current_odometer_km));
    setEngineHours(String(v.engine_hours ?? 0));
    setSvcInterval(String(v.service_interval_km));
    setInsIssued(formatComplianceDate(v.insurance_issued_at));
    setInsExp(formatComplianceDate(v.insurance_expires_at));
    setRoadTaxIssued(formatComplianceDate(v.road_tax_issued_at));
    setRoadTaxExp(formatComplianceDate(v.road_tax_expires_at));
    setFitIssued(formatComplianceDate(v.fitness_issued_at));
    setFitExp(formatComplianceDate(v.fitness_expires_at));
    setNotes(v.notes ?? "");
    setSubTab("onboard");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function docExpiryBadge(label: string, rawDate: string | null | undefined) {
    const dateStr = formatComplianceDate(rawDate);
    if (!dateStr) return null;
    const daysLeft = Math.ceil((new Date(`${dateStr}T00:00:00Z`).getTime() - Date.now()) / 86400_000);
    if (daysLeft < 0) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-destructive/15 px-2.5 py-0.5 text-[10px] font-bold text-destructive">
          <AlertTriangle className="size-3 shrink-0" />
          {label}: {dateStr} (EXPIRED)
        </span>
      );
    }
    if (daysLeft <= 30) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-900">
          <AlertTriangle className="size-3 shrink-0 text-amber-700" />
          {label}: {dateStr} ({daysLeft}d left)
        </span>
      );
    }
    return (
      <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[10px] text-muted-foreground">
        {label}: {dateStr}
      </span>
    );
  }

  // Bulk preview state
  const [bulkPreview, setBulkPreview] = useState<{
    rows: import("@/services/operator.service").BulkVehiclePreviewRow[];
    validCount: number;
    errorCount: number;
  } | null>(null);
  const [bulkFileName, setBulkFileName] = useState<string | null>(null);
  const [bulkFileSize, setBulkFileSize] = useState<number>(0);
  const [bulkDragging, setBulkDragging] = useState(false);
  const [bulkParsing, setBulkParsing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Maintenance state
  const [maintVehId, setMaintVehId] = useState("");
  const [maintKind, setMaintKind] = useState<"routine_service" | "breakdown" | "inspection">("routine_service");
  const [maintCategory, setMaintCategory] = useState("");
  const [maintDesc, setMaintDesc] = useState("");
  const [maintCost, setMaintCost] = useState(0);
  const [decisionMap, setDecisionMap] = useState<Record<string, "minor_resolved" | "major_maintenance">>({});
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const vehiclesQ = useQuery({
    queryKey: ["operator-fms-vehicles"],
    refetchInterval: 20_000,
    queryFn: () => operatorService.listFmsVehicles(),
  });

  const logsQ = useQuery({
    queryKey: ["operator-fleet"],
    refetchInterval: 30_000,
    queryFn: () => operatorService.getFleet(),
  });

  const maintQ = useQuery({
    queryKey: ["operator-fms-maint"],
    enabled: subTab === "maintenance",
    queryFn: () => operatorService.listMaintenanceRecords(),
  });

  const reportQ = useQuery({
    queryKey: ["operator-fms-weekly", reportStart],
    enabled: subTab === "reports",
    queryFn: () => operatorService.getWeeklyFleetReport(reportStart),
  });

  const complianceQ = useQuery({
    queryKey: ["operator-compliance-alerts"],
    refetchInterval: 60_000,
    queryFn: () => operatorService.getComplianceAlerts(),
  });

  const vehicles = vehiclesQ.data ?? [];
  const fleetLogs = logsQ.data ?? [];
  const filteredVehicles = vehicles.filter((v) => {
    const okStatus = statusFilter === "ALL" || v.fleet_status === statusFilter;
    const okTerm =
      !terminalFilter.trim() ||
      (v.current_terminal_code ?? "").toLowerCase().includes(terminalFilter.trim().toLowerCase());
    return okStatus && okTerm;
  });

  const availableCount = vehicles.filter((v) => v.fleet_status === "AVAILABLE").length;
  const enRouteCount = vehicles.filter((v) => v.fleet_status === "EN_ROUTE").length;
  const maintCount = vehicles.filter((v) => v.fleet_status === "IN_MAINTENANCE").length;

  function downloadCsvTemplate() {
    const csv = [
      "plate_number,make_model,year_of_manufacture,seat_capacity,seat_layout_code,initial_odometer_km,initial_engine_hours,service_interval_km,insurance_issued_at,insurance_expires_at,road_tax_issued_at,road_tax_expires_at,fitness_issued_at,fitness_expires_at,notes",
      "ABB7833,Scania Marcopolo,2022,48,2x2,125000,3200,10000,2026-01-15,2027-01-15,2026-01-15,2027-01-15,2026-01-15,2027-01-15,Executive blue coach",
      "BAP4410,Yutong ZK6122,2023,55,2x2,82400,2100,10000,2026-03-01,2027-03-01,2026-03-01,2027-03-01,2026-03-01,2027-03-01,Main Copperbelt express",
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "tripagent-fleet-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function processBulkFile(file: File | undefined) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".csv") && !lower.endsWith(".xlsx")) {
      toast.error("Unsupported file type. Please upload a .csv or .xlsx fleet sheet.");
      return;
    }
    setBulkParsing(true);
    setBulkFileName(file.name);
    setBulkFileSize(file.size);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const result = String(reader.result || "");
        const base64Content = result.includes(",") ? result.split(",")[1]! : btoa(result);
        const preview = await operatorService.previewBulkVehicles({
          fileName: file.name,
          base64Content,
        });
        setBulkPreview(preview);
        toast.success(`Parsed ${preview.rows.length} row(s) from ${file.name}`);
      } catch (err) {
        setBulkPreview(null);
        toast.error(err instanceof Error ? err.message : "Could not parse uploaded file");
      } finally {
        setBulkParsing(false);
      }
    };
    reader.onerror = () => {
      setBulkParsing(false);
      toast.error("Could not read file from device");
    };
    reader.readAsDataURL(file);
  }

  function handleBulkUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    processBulkFile(file);
  }

  function handleBulkDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setBulkDragging(false);
    const file = e.dataTransfer.files?.[0];
    processBulkFile(file);
  }

  function clearBulkUpload() {
    setBulkPreview(null);
    setBulkFileName(null);
    setBulkFileSize(0);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function downloadWeeklyCsv() {
    if (!reportQ.data) return;
    const hdr =
      "Plate,MakeModel,TotalKm,DeltaVsAvgKm,TripsCompleted,DrivingHrs,StationHrs,MaintDowntimeHrs,LoadFactorPct,GrossRevenueZMW,MaintCostZMW,NetEconomicsZMW,OTPPct";
    const lines = reportQ.data.rows.map((r) =>
      [
        r.plate_number,
        r.make_model ?? "",
        r.total_km,
        r.delta_vs_fleet_avg_km,
        r.trips_completed,
        r.driving_hours,
        r.station_hours,
        r.maintenance_downtime_hours,
        r.load_factor_pct,
        r.gross_revenue_zmw,
        r.maintenance_cost_zmw,
        r.net_unit_economics_zmw,
        r.otp_pct ?? "",
      ].join(","),
    );
    const blob = new Blob([[hdr, ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tripagent-fms-weekly-${reportStart}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase text-accent">Operator Fleet Management System</p>
          <h1 className="mt-1 text-3xl font-semibold">Live Fleet Command &amp; Analytics</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            State machine tracking, CSV/XLSX bulk fleet onboarding, maintenance logs, and weekly bus unit economics.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onTogglePublic}
            className="rounded-full border px-4 py-2 text-xs font-semibold"
          >
            Preview passenger search
          </button>
          <Link
            to="/operator"
            className="rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
          >
            Open dispatch &amp; schedules
          </Link>
        </div>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-4">
        <div className="rounded-2xl bg-secondary p-4">
          <p className="text-xs uppercase text-muted-foreground">Registered buses</p>
          <p className="text-2xl font-bold">{vehicles.length}</p>
        </div>
        <div className="rounded-2xl bg-secondary p-4">
          <p className="text-xs uppercase text-muted-foreground">Available ready</p>
          <p className="text-2xl font-bold text-emerald-700">{availableCount}</p>
        </div>
        <div className="rounded-2xl bg-secondary p-4">
          <p className="text-xs uppercase text-muted-foreground">En route active</p>
          <p className="text-2xl font-bold text-primary">{enRouteCount}</p>
        </div>
        <div className="rounded-2xl bg-secondary p-4">
          <p className="text-xs uppercase text-muted-foreground">In maintenance</p>
          <p className="text-2xl font-bold text-destructive">{maintCount}</p>
        </div>
      </div>

      {(complianceQ.data?.expiringVehicles.length ?? 0) > 0 && (
        <div className="mt-5 space-y-1.5 rounded-2xl border border-amber-500/50 bg-amber-50/80 p-4 text-xs text-amber-950">
          <p className="font-bold">
            Compliance Expiry Alert ({complianceQ.data!.expiringVehicles.length} bus
            {complianceQ.data!.expiringVehicles.length === 1 ? "" : "es"} due within 30 days or expired)
          </p>
          <div className="flex flex-wrap gap-2">
            {complianceQ.data!.expiringVehicles.map((ev) => (
              <span key={ev.id} className="inline-flex items-center gap-1 rounded-full border border-amber-600/30 bg-white px-2.5 py-1 font-medium">
                <AlertTriangle className="size-3 shrink-0 text-amber-700" />
                <strong>{ev.registration_no}</strong>
                {ev.insurance_expires_at ? ` · Ins: ${formatComplianceDate(ev.insurance_expires_at)}` : ""}
                {ev.road_tax_expires_at ? ` · Tax: ${formatComplianceDate(ev.road_tax_expires_at)}` : ""}
                {ev.fitness_expires_at ? ` · Fit: ${formatComplianceDate(ev.fitness_expires_at)}` : ""}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        {(
          [
            ["matrix", "Live Fleet Matrix"],
            ["onboard", "Onboard & Bulk CSV/XLSX"],
            ["maintenance", "Maintenance & Breakdowns"],
            ["reports", "Weekly Bus Reports"],
          ] as const
        ).map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSubTab(k)}
            className={`rounded-full px-4 py-2 text-sm font-bold ${subTab === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {subTab === "matrix" && (
        <div className="mt-6 space-y-4">
          <div className="flex flex-wrap gap-2">
            {(["ALL", "AVAILABLE", "ASSIGNED", "AT_DEPARTURE_STATION", "EN_ROUTE", "ARRIVED", "IN_MAINTENANCE"] as const).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-full border px-3 py-1 text-xs font-bold ${statusFilter === st ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"
                    }`}
                >
                  {st.replace(/_/g, " ")}
                </button>
              ),
            )}
            <input
              value={terminalFilter}
              onChange={(e) => setTerminalFilter(e.target.value)}
              placeholder="Filter terminal code…"
              className="input w-48 py-1 text-xs"
            />
          </div>

          {filteredVehicles.length === 0 ? (
            <div className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">
              No fleet buses match filter. Use <strong>Onboard &amp; Bulk CSV/XLSX</strong> above to register your buses.
            </div>
          ) : (
            filteredVehicles.map((v) => {
              const kmSinceService = Math.max(0, v.current_odometer_km - v.last_service_odometer_km);
              const svcPct = Math.min(100, Math.round((kmSinceService / Math.max(1, v.service_interval_km)) * 100));
              const activity = fleetLogs.find((fl) => fl.bus_name.toUpperCase() === v.registration_no.toUpperCase());
              return (
                <article key={v.id} className="space-y-3 rounded-2xl border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <BusFront className="size-5 text-primary" />
                        <h2 className="font-display text-xl font-semibold">{v.registration_no}</h2>
                        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-bold">
                          {v.make_model || v.bus_type} · {v.seats_total} seats ({v.seat_layout})
                        </span>
                        {v.current_terminal_code && (
                          <span className="rounded-full border px-2 py-0.5 text-xs">
                            Terminal: {v.current_terminal_code}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Odometer: <strong>{v.current_odometer_km.toLocaleString()} km</strong> · Engine:{" "}
                        <strong>{v.engine_hours} hrs</strong>
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {docExpiryBadge("Insurance", v.insurance_expires_at)}
                        {docExpiryBadge("Road Tax", v.road_tax_expires_at)}
                        {docExpiryBadge("Fitness", v.fitness_expires_at)}
                      </div>
                      {v.active_trip && (
                        <p className="mt-1 text-xs font-semibold text-primary">
                          Active Route: {v.active_trip.origin} → {v.active_trip.destination} ({time(v.active_trip.depart_at)}
                          {v.active_trip.delay_minutes > 0 ? ` · ${v.active_trip.delay_minutes}m late` : ""}) · Crew:{" "}
                          {v.active_trip.driver_name || "—"}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startEditBus(v)}
                        className="rounded-lg border px-2.5 py-1 text-xs font-semibold hover:bg-secondary"
                      >
                        Edit Bus
                      </button>
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-bold ${v.fleet_status === "IN_MAINTENANCE"
                            ? "bg-destructive/15 text-destructive"
                            : v.fleet_status === "EN_ROUTE"
                              ? "bg-accent/20 text-accent-foreground"
                              : "bg-primary/10 text-primary"
                          }`}
                      >
                        {v.fleet_status.replace(/_/g, " ")}
                      </span>
                      {v.fleet_status === "IN_MAINTENANCE" ? (
                        <span
                          title="Locked in Maintenance Log — cannot be overridden anywhere until released from Maintenance & Breakdowns"
                          className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-xs font-bold text-destructive"
                        >
                          Locked (Release in Maintenance tab)
                        </span>
                      ) : (
                        <select
                          aria-label={`Override ${v.registration_no}`}
                          value={v.fleet_status}
                          onChange={async (e) => {
                            const reason = window.prompt("Emergency override reason code (required):", "DISPATCH_OVERRIDE");
                            if (!reason?.trim()) return;
                            try {
                              await operatorService.overrideVehicleStatus(v.id, {
                                toStatus: e.target.value as import("@/services/operator.service").FleetVehicleStatus,
                                reasonCode: reason.trim(),
                              });
                              toast.success(`Override logged for ${v.registration_no}`);
                              qc.invalidateQueries({ queryKey: ["operator-fms-vehicles"] });
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : "Override failed");
                            }
                          }}
                          className="rounded-lg border bg-background px-2 py-1 text-xs"
                        >
                          <option value="AVAILABLE">AVAILABLE</option>
                          <option value="ASSIGNED">ASSIGNED</option>
                          <option value="AT_DEPARTURE_STATION">AT DEPARTURE</option>
                          <option value="EN_ROUTE">EN ROUTE</option>
                          <option value="ARRIVED">ARRIVED</option>
                          <option value="IN_MAINTENANCE">IN MAINTENANCE</option>
                        </select>
                      )}
                    </div>
                  </div>

                  {/* Service Interval Health Bar */}
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Maintenance health ({kmSinceService.toLocaleString()} / {v.service_interval_km.toLocaleString()} km since service)</span>
                      <span className={svcPct >= 90 ? "font-bold text-destructive" : ""}>{svcPct}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full ${svcPct >= 90 ? "bg-destructive" : svcPct >= 70 ? "bg-amber-500" : "bg-primary"}`}
                        style={{ width: `${svcPct}%` }}
                      />
                    </div>
                  </div>

                  {activity && activity.recent_trips.length > 0 && (
                    <details className="rounded-xl bg-background p-3 text-xs">
                      <summary className="cursor-pointer font-semibold text-primary">
                        Activity log ({activity.recent_trips.length} recent trips · {activity.total_seats_sold} seats booked)
                      </summary>
                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full text-left">
                          <thead>
                            <tr className="border-b text-muted-foreground">
                              <th className="py-1 pr-3">Route</th>
                              <th className="py-1 pr-3">Departure</th>
                              <th className="py-1 pr-3">Driver</th>
                              <th className="py-1">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {activity.recent_trips.map((rt) => (
                              <tr key={rt.id} className="border-t">
                                <td className="py-1 pr-3">{rt.origin} → {rt.destination}</td>
                                <td className="py-1 pr-3">{day(rt.depart_at)} {time(rt.depart_at)}</td>
                                <td className="py-1 pr-3">{rt.driver_name || "—"}</td>
                                <td className="py-1 font-semibold">{liveLabel(rt.live_status)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {subTab === "onboard" && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <form
            className="space-y-3 rounded-2xl border bg-card p-5 text-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await operatorService.saveFmsVehicle({
                  plateNumber: plate,
                  makeModel,
                  yearOfManufacture: year.trim() ? Number(year) : null,
                  seatCapacity: Number(seats),
                  seatLayoutCode: layoutCode,
                  busType: makeModel,
                  initialOdometerKm: odoKm.trim() ? Number(odoKm) : 0,
                  initialEngineHours: engineHours.trim() ? Number(engineHours) : 0,
                  serviceIntervalKm: svcInterval.trim() ? Number(svcInterval) : 10000,
                  insuranceIssuedAt: insIssued || null,
                  insuranceExpiresAt: insExp || null,
                  roadTaxIssuedAt: roadTaxIssued || null,
                  roadTaxExpiresAt: roadTaxExp || null,
                  fitnessIssuedAt: fitIssued || null,
                  fitnessExpiresAt: fitExp || null,
                  notes: notes || null,
                });
                toast.success(
                  editingVehicleId
                    ? `Updated ${plate.toUpperCase()} compliance & fleet details`
                    : "Vehicle registered/updated in FMS fleet",
                );
                resetBusForm();
                qc.invalidateQueries({ queryKey: ["operator-fms-vehicles"] });
                qc.invalidateQueries({ queryKey: ["operator-compliance-alerts"] });
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Failed to save vehicle");
              }
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
                <Plus className="size-4 text-primary" />{" "}
                {editingVehicleId ? `Edit Bus: ${plate}` : "Manual Bus Registration & Compliance"}
              </h2>
              {editingVehicleId && (
                <button
                  type="button"
                  onClick={resetBusForm}
                  className="rounded-full border px-3 py-1 text-xs font-semibold"
                >
                  Cancel edit
                </button>
              )}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="text-xs font-semibold">
                Number plate
                <input value={plate} onChange={(e) => setPlate(e.target.value)} required placeholder="e.g. ABB7833" className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Make &amp; model
                <input value={makeModel} onChange={(e) => setMakeModel(e.target.value)} required placeholder="e.g. Yutong ZK6122" className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Year of manufacture
                <input type="number" value={year} onChange={(e) => setYear(e.target.value)} placeholder="e.g. 2022" className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Seat capacity
                <input type="number" min={1} max={100} value={seats} onChange={(e) => setSeats(e.target.value)} required placeholder="e.g. 48 seats" className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Seat layout
                <select value={layoutCode} onChange={(e) => setLayoutCode(e.target.value as "2x2" | "2x1" | "3x2" | "1x1")} className="input mt-1 font-normal">
                  <option value="2x2">Layout 2x2</option>
                  <option value="2x1">Layout 2x1 (Luxury)</option>
                  <option value="3x2">Layout 3x2</option>
                  <option value="1x1">Layout 1x1</option>
                </select>
              </label>
              <label className="text-xs font-semibold">
                Initial odometer (km)
                <input type="number" min={0} value={odoKm} onChange={(e) => setOdoKm(e.target.value)} placeholder="e.g. 0 km (or current reading)" className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Initial engine hours
                <input type="number" min={0} value={engineHours} onChange={(e) => setEngineHours(e.target.value)} placeholder="e.g. 0 hrs (or current reading)" className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Service interval (km)
                <input type="number" min={500} value={svcInterval} onChange={(e) => setSvcInterval(e.target.value)} placeholder="e.g. 10000 km between services" className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Insurance issue date <input type="date" value={insIssued} onChange={(e) => setInsIssued(e.target.value)} className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Insurance expiry date <input type="date" value={insExp} onChange={(e) => setInsExp(e.target.value)} className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Road tax issue date <input type="date" value={roadTaxIssued} onChange={(e) => setRoadTaxIssued(e.target.value)} className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Road tax expiry date <input type="date" value={roadTaxExp} onChange={(e) => setRoadTaxExp(e.target.value)} className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Fitness issue date <input type="date" value={fitIssued} onChange={(e) => setFitIssued(e.target.value)} className="input mt-1 font-normal" />
              </label>
              <label className="text-xs font-semibold">
                Fitness expiry date <input type="date" value={fitExp} onChange={(e) => setFitExp(e.target.value)} className="input mt-1 font-normal" />
              </label>
            </div>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Fleet notes / VIN / color" className="input" />
            <button className="w-full rounded-xl bg-primary py-2.5 font-bold text-primary-foreground">
              {editingVehicleId ? "Update bus details" : "Save vehicle to fleet"}
            </button>
          </form>

          <div className="space-y-4 rounded-2xl border bg-card p-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
                <Upload className="size-4 text-accent" /> Bulk CSV / Excel (.xlsx) Import
              </h2>
              <button
                type="button"
                onClick={downloadCsvTemplate}
                className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold"
              >
                <Download className="size-3.5" /> CSV Template
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              Columns: <code>plate_number, make_model, year_of_manufacture, seat_capacity, seat_layout_code, initial_odometer_km, initial_engine_hours, service_interval_km, insurance_issued_at, insurance_expires_at, road_tax_issued_at, road_tax_expires_at, fitness_issued_at, fitness_expires_at, notes</code>.
            </p>
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragEnter={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setBulkDragging(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setBulkDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.currentTarget === e.target) setBulkDragging(false);
              }}
              onDrop={handleBulkDrop}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition ${
                bulkDragging
                  ? "border-primary bg-primary/10 ring-2 ring-primary/20"
                  : "border-muted-foreground/30 bg-background hover:border-primary/60 hover:bg-primary/5"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx"
                onChange={handleBulkUpload}
                className="sr-only"
              />
              <div className={`rounded-full p-3 ${bulkDragging ? "bg-primary/20 text-primary" : "bg-secondary text-primary"}`}>
                {bulkFileName ? <FileSpreadsheet className="size-6" /> : <Upload className="size-6" />}
              </div>
              {bulkParsing ? (
                <p className="mt-3 text-sm font-semibold text-primary">Parsing fleet file…</p>
              ) : bulkFileName ? (
                <div className="mt-3 space-y-1">
                  <p className="text-sm font-semibold">{bulkFileName}</p>
                  <p className="text-xs text-muted-foreground">
                    {(bulkFileSize / 1024).toFixed(1)} KB · Drop another file or click to replace
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      clearBulkUpload();
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-full border bg-card px-3 py-1 text-[11px] font-semibold text-muted-foreground hover:text-destructive"
                  >
                    <X className="size-3" /> Clear file
                  </button>
                </div>
              ) : (
                <div className="mt-3 space-y-1">
                  <p className="text-sm font-semibold">
                    {bulkDragging ? "Drop your fleet sheet here" : "Drag & drop CSV or Excel (.xlsx) here"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    or <span className="font-semibold text-primary underline">browse files</span> from your computer
                  </p>
                </div>
              )}
            </div>

            {bulkPreview && (
              <div className="space-y-3 border-t pt-3 text-xs">
                <p className="font-bold">
                  Preview: <span className="text-emerald-700">{bulkPreview.validCount} valid</span> ·{" "}
                  <span className="text-destructive">{bulkPreview.errorCount} with errors</span>
                </p>
                <div className="max-h-56 overflow-auto rounded-lg border">
                  <table className="w-full text-left">
                    <thead className="border-b bg-muted">
                      <tr>
                        <th className="p-2">Row</th>
                        <th className="p-2">Plate</th>
                        <th className="p-2">Make/Model</th>
                        <th className="p-2">Seats</th>
                        <th className="p-2">Validation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bulkPreview.rows.map((r) => (
                        <tr key={r.rowIndex} className="border-t">
                          <td className="p-2">{r.rowIndex}</td>
                          <td className="p-2 font-bold">{r.plate_number || "—"}</td>
                          <td className="p-2">{r.make_model}</td>
                          <td className="p-2">{r.seat_capacity}</td>
                          <td className="p-2">
                            {r.valid ? (
                              <span className="font-bold text-emerald-700">✓ Ready</span>
                            ) : (
                              <span className="text-destructive">{r.errors.join("; ")}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button
                  type="button"
                  disabled={bulkPreview.validCount === 0}
                  onClick={async () => {
                    try {
                      const res = await operatorService.commitBulkVehicles(bulkPreview.rows);
                      toast.success(`Imported ${res.insertedCount} vehicle(s) atomically`);
                      clearBulkUpload();
                      qc.invalidateQueries({ queryKey: ["operator-fms-vehicles"] });
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Bulk import failed");
                    }
                  }}
                  className="w-full rounded-xl bg-accent py-2.5 font-bold text-accent-foreground disabled:opacity-50"
                >
                  Commit {bulkPreview.validCount} Valid Bus(es)
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === "maintenance" && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[360px_1fr]">
          <form
            className="h-fit space-y-3 rounded-2xl border bg-card p-5 text-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!maintVehId) {
                toast.error("Select a vehicle");
                return;
              }
              try {
                await operatorService.createMaintenanceRecord({
                  vehicleId: maintVehId,
                  recordKind: maintKind,
                  issueCategory: maintCategory,
                  description: maintDesc,
                  costZmw: maintCost,
                  lockVehicleToMaintenance: true,
                });
                toast.success("Maintenance logged & bus locked IN_MAINTENANCE");
                setMaintCategory("");
                setMaintDesc("");
                setMaintCost(0);
                qc.invalidateQueries({ queryKey: ["operator-fms-maint"] });
                qc.invalidateQueries({ queryKey: ["operator-fms-vehicles"] });
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Failed to log maintenance");
              }
            }}
          >
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
              <Wrench className="size-4 text-primary" /> Log Service / Breakdown
            </h2>
            <select value={maintVehId} onChange={(e) => setMaintVehId(e.target.value)} required className="input">
              <option value="">Select bus…</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registration_no} · {v.make_model || v.bus_type}
                </option>
              ))}
            </select>
            <select value={maintKind} onChange={(e) => setMaintKind(e.target.value as "routine_service" | "breakdown" | "inspection")} className="input">
              <option value="routine_service">Routine Service</option>
              <option value="breakdown">Breakdown</option>
              <option value="inspection">Inspection</option>
            </select>
            <input value={maintCategory} onChange={(e) => setMaintCategory(e.target.value)} required placeholder="Issue category (e.g. Brakes / 10k Service)" className="input" />
            <input type="number" min={0} step="0.01" value={maintCost} onChange={(e) => setMaintCost(Number(e.target.value))} placeholder="Estimated cost (ZMW)" className="input" />
            <textarea value={maintDesc} onChange={(e) => setMaintDesc(e.target.value)} placeholder="Notes / parts replaced" className="input min-h-20" />
            <button className="w-full rounded-xl bg-accent py-2.5 font-bold text-accent-foreground">
              Log &amp; Lock Bus
            </button>
          </form>

          <div className="space-y-3">
            {(maintQ.data ?? []).map((m) => (
              <article key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 text-xs">
                <div>
                  <p className="text-sm font-bold">
                    {m.registration_no} · {m.issue_category}{" "}
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] uppercase">
                      {m.record_kind.replace(/_/g, " ")}
                    </span>
                  </p>
                  <p className="text-muted-foreground">
                    Started {day(m.started_at)} {time(m.started_at)} · Cost: {kwacha(m.cost_zmw)}
                    {m.resolved_at ? ` · Resolved ${day(m.resolved_at)} ${time(m.resolved_at)}` : " · ACTIVE DOWNTIME"}
                  </p>
                  {m.description && <p className="mt-1">{m.description}</p>}
                </div>
                {m.status === "open" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Decision for ${m.registration_no}`}
                      value={decisionMap[m.id] ?? "minor_resolved"}
                      onChange={(e) =>
                        setDecisionMap({
                          ...decisionMap,
                          [m.id]: e.target.value as "minor_resolved" | "major_maintenance",
                        })
                      }
                      className="rounded-lg border bg-background px-2.5 py-2 text-xs font-semibold"
                    >
                      <option value="minor_resolved">Minor issue → Resolve &amp; Return Available</option>
                      <option value="major_maintenance">Major issue → Lock in Maintenance Log</option>
                    </select>
                    <button
                      type="button"
                      disabled={resolvingId === m.id}
                      onClick={async () => {
                        const decision = decisionMap[m.id] ?? "minor_resolved";
                        setResolvingId(m.id);
                        try {
                          await operatorService.resolveMaintenanceRecord(m.id, {
                            releaseVehicle: decision === "minor_resolved",
                            decisionOutcome: decision,
                          });
                          toast.success(
                            decision === "minor_resolved"
                              ? "Minor issue resolved & bus returned to AVAILABLE"
                              : "Major issue logged — bus locked IN_MAINTENANCE until released",
                          );
                          qc.invalidateQueries({ queryKey: ["operator-fms-maint"] });
                          qc.invalidateQueries({ queryKey: ["operator-fms-vehicles"] });
                          qc.invalidateQueries({ queryKey: ["op-alerts"] });
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Failed to update breakdown status");
                        } finally {
                          setResolvingId(null);
                        }
                      }}
                      className={`rounded-xl px-3 py-2 font-bold disabled:opacity-50 ${
                        (decisionMap[m.id] ?? "minor_resolved") === "major_maintenance"
                          ? "bg-destructive text-destructive-foreground"
                          : "bg-primary text-primary-foreground"
                      }`}
                    >
                      {resolvingId === m.id
                        ? "Saving…"
                        : (decisionMap[m.id] ?? "minor_resolved") === "major_maintenance"
                          ? "Move to Maintenance & Lock"
                          : "Resolve & Release Bus"}
                    </button>
                  </div>
                ) : m.status === "in_progress" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-destructive/15 px-2.5 py-1 font-bold text-destructive">
                      LOCKED IN MAINTENANCE
                    </span>
                    <button
                      type="button"
                      disabled={resolvingId === m.id}
                      onClick={async () => {
                        setResolvingId(m.id);
                        try {
                          await operatorService.resolveMaintenanceRecord(m.id, {
                            releaseVehicle: true,
                            decisionOutcome: "minor_resolved",
                            notes: "Released after maintenance completion",
                          });
                          toast.success("Maintenance completed — bus released to AVAILABLE");
                          qc.invalidateQueries({ queryKey: ["operator-fms-maint"] });
                          qc.invalidateQueries({ queryKey: ["operator-fms-vehicles"] });
                          qc.invalidateQueries({ queryKey: ["op-alerts"] });
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Could not release bus");
                        } finally {
                          setResolvingId(null);
                        }
                      }}
                      className="rounded-xl bg-primary px-3 py-2 font-bold text-primary-foreground disabled:opacity-50"
                    >
                      {resolvingId === m.id ? "Releasing…" : "Release from Maintenance"}
                    </button>
                  </div>
                ) : (
                  <span className="rounded-full bg-emerald-100 px-2.5 py-1 font-bold text-emerald-800">
                    RESOLVED
                  </span>
                )}
              </article>
            ))}
          </div>
        </div>
      )}

      {subTab === "reports" && (
        <div className="mt-6 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border bg-card p-4 text-xs">
            <label className="font-semibold">
              7-Day Window Starting:
              <input
                type="date"
                value={reportStart}
                onChange={(e) => setReportStart(e.target.value)}
                className="input mt-1"
              />
            </label>
            {reportQ.data && (
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  Window: <strong>{reportQ.data.startDate}</strong> → <strong>{reportQ.data.endDate}</strong> · Fleet Avg:{" "}
                  <strong>{reportQ.data.fleetAverageKm} km</strong>
                </span>
                <button
                  type="button"
                  onClick={downloadWeeklyCsv}
                  className="inline-flex items-center gap-1 rounded-full bg-primary px-4 py-2 font-bold text-primary-foreground"
                >
                  <Download className="size-3.5" /> Export Weekly CSV
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-full border px-4 py-2 font-semibold"
                >
                  Print / Save PDF
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-2xl border bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-secondary uppercase text-muted-foreground">
                <tr>
                  <th className="p-3">Plate</th>
                  <th className="p-3">Km (Δ Avg)</th>
                  <th className="p-3">Trips</th>
                  <th className="p-3">Drive / Stn / Maint (h)</th>
                  <th className="p-3">Load %</th>
                  <th className="p-3">Revenue - Maint = Net</th>
                  <th className="p-3">OTP %</th>
                </tr>
              </thead>
              <tbody>
                {(reportQ.data?.rows ?? []).map((r) => (
                  <tr key={r.vehicle_id} className="border-t">
                    <td className="p-3 font-bold">
                      {r.plate_number}
                      {r.make_model ? <span className="block font-normal text-muted-foreground">{r.make_model}</span> : null}
                    </td>
                    <td className="p-3">
                      {r.total_km} km{" "}
                      <span className={r.delta_vs_fleet_avg_km >= 0 ? "text-emerald-700" : "text-amber-700"}>
                        ({r.delta_vs_fleet_avg_km >= 0 ? "+" : ""}{r.delta_vs_fleet_avg_km})
                      </span>
                    </td>
                    <td className="p-3">{r.trips_completed}</td>
                    <td className="p-3">
                      {r.driving_hours} / {r.station_hours} / {r.maintenance_downtime_hours}
                    </td>
                    <td className="p-3">{r.load_factor_pct}%</td>
                    <td className="p-3 font-semibold">
                      {kwacha(r.gross_revenue_zmw)} - {kwacha(r.maintenance_cost_zmw)} = {kwacha(r.net_unit_economics_zmw)}
                    </td>
                    <td className="p-3">{r.otp_pct !== null ? `${r.otp_pct}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </main>
  );
}

function TravellerBusSearch({ onBackToFleet }: { onBackToFleet?: () => void }) {
  const s = Route.useSearch();
  const [sort, setSort] = useState<"time" | "price">("time");
  const [slots, setSlots] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [selectedReturnId, setSelectedReturnId] = useState("");

  const q = useQuery({
    queryKey: ["search", s.from, s.to, s.date],
    queryFn: () => tripsService.search({ from: s.from, to: s.to, date: s.date }),
  });

  const returnQ = useQuery({
    queryKey: ["search-return", s.to, s.from, s.returnDate],
    enabled: Boolean(s.returnDate),
    queryFn: () =>
      tripsService.search({ from: s.to, to: s.from, date: s.returnDate ?? "" }),
  });

  const toggle = (arr: string[], v: string, set: (x: string[]) => void) =>
    set(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  let list = (q.data ?? []).filter(
    (t) =>
      (slots.length === 0 || SLOTS.some((sl) => slots.includes(sl.key) && sl.test(lusakaHour(t.depart_at)))) &&
      (types.length === 0 || types.includes(t.bus_type)),
  );
  list = [...list].sort((a, b) =>
    sort === "price" ? Number(a.price) - Number(b.price) : a.depart_at.localeCompare(b.depart_at),
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      {onBackToFleet && (
        <div className="mb-3 flex justify-end">
          <button type="button" onClick={onBackToFleet} className="text-xs font-semibold text-primary underline">
            ← Back to Operator Fleet View
          </button>
        </div>
      )}
      <BusSearch initial={s} compact />

      {s.returnDate && (
        <div className="mt-4 rounded-xl border bg-secondary/60 p-4 text-sm">
          <p className="font-bold">
            Round-trip selected · Return leg ({s.to || "Destination"} → {s.from || "Origin"} on{" "}
            {day(`${s.returnDate}T12:00:00+02:00`)})
          </p>
          {returnQ.isLoading ? (
            <p className="mt-1 text-xs text-muted-foreground">Finding return buses…</p>
          ) : (returnQ.data ?? []).length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              No return departures found for that date — you can still book your outbound leg now.
            </p>
          ) : (
            <select
              aria-label="Choose return bus"
              value={selectedReturnId}
              onChange={(e) => setSelectedReturnId(e.target.value)}
              className="input mt-2 max-w-xl"
            >
              <option value="">Optional: pair a return trip at checkout</option>
              {(returnQ.data ?? []).map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.operator_name} · {time(rt.depart_at)} → {time(rt.eta_at)} · {kwacha(rt.price)} ({rt.seats_left} left)
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <div className="mt-6 grid gap-6 md:grid-cols-[220px_1fr]">
        <aside className="space-y-5 text-sm">
          <div>
            <p className="mb-2 font-bold">Sort by</p>
            {(["time", "price"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2 py-1">
                <input type="radio" checked={sort === k} onChange={() => setSort(k)} />
                {k === "time" ? "Earliest departure" : "Lowest price"}
              </label>
            ))}
          </div>
          <div>
            <p className="mb-2 font-bold">Departure time</p>
            {SLOTS.map((sl) => (
              <label key={sl.key} className="flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  checked={slots.includes(sl.key)}
                  onChange={() => toggle(slots, sl.key, setSlots)}
                />
                {sl.label}
              </label>
            ))}
          </div>
          <div>
            <p className="mb-2 font-bold">Bus type</p>
            {BUS_TYPES.map((t) => (
              <label key={t} className="flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  checked={types.includes(t)}
                  onChange={() => toggle(types, t, setTypes)}
                />
                {t}
              </label>
            ))}
          </div>
        </aside>

        <section className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {q.data ? `${list.length} bus${list.length === 1 ? "" : "es"} found` : ""}
          </p>
          <h1 className="text-2xl font-semibold">
            {s.from || "Anywhere"} → {s.to || "Anywhere"}{" "}
            {s.date && (
              <span className="text-base font-normal text-muted-foreground">
                · {day(s.date + "T12:00:00+02:00")}
              </span>
            )}
          </h1>
          {q.isLoading && <p>Finding buses…</p>}
          {q.error && <p className="text-destructive">Couldn't load buses. Please try again.</p>}
          {!q.isLoading && list.length === 0 && (
            <p className="rounded-2xl bg-secondary p-6 text-muted-foreground">
              No buses found for this search. Try another date or leave the date empty.
            </p>
          )}
          {list.map((t) => (
            <TripCard key={t.id} t={t} {...(selectedReturnId ? { returnTripId: selectedReturnId } : {})} />
          ))}
        </section>
      </div>
    </main>
  );
}

function TripCard({ t, returnTripId }: { t: SearchTrip; returnTripId?: string }) {
  const [open, setOpen] = useState(false);
  const full = t.seats_left <= 0;

  return (
    <article className="overflow-hidden rounded-2xl border bg-card transition hover:shadow-sm">
      <div className="grid gap-4 p-5 md:grid-cols-[1fr_auto]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            {t.operator_logo_url && (
              <img
                src={t.operator_logo_url}
                alt={`${t.operator_name} logo`}
                className="size-8 rounded-lg border bg-white object-contain p-0.5"
              />
            )}
            <p className="inline-flex items-center gap-1 font-display text-lg">
              {t.operator_name}
              {t.operator_approved && <VerifiedBadge size="sm" />}
            </p>
            <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold">
              {t.bus_type}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${t.service_mode === "enroute_segmented"
                  ? "bg-primary/10 text-primary"
                  : "bg-muted text-muted-foreground"
                }`}
            >
              {t.service_mode === "enroute_segmented"
                ? `Enroute · ${t.stops_count ?? 2} stops`
                : "Direct Express"}
            </span>
            {t.seat_layout && (
              <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                {t.seat_layout}
              </span>
            )}
            {t.bus_name && <span className="text-xs text-muted-foreground">{t.bus_name}</span>}
            {t.rating_avg !== null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                <Star className="size-3 fill-amber-500 text-amber-500" />
                {t.rating_avg} ({t.rating_count})
              </span>
            )}
            {t.on_time_pct !== null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                <ShieldCheck className="size-3" /> {t.on_time_pct}% on-time
              </span>
            )}
          </div>

          <div className="mt-3 flex items-center gap-4">
            <div>
              <p className="text-2xl font-bold">{time(t.depart_at)}</p>
              <p className="text-xs text-muted-foreground">{t.origin}</p>
            </div>
            <div className="flex-1 border-t border-dashed text-center text-xs text-muted-foreground">
              <span className="relative -top-2 bg-card px-2">{duration(t.depart_at, t.eta_at)}</span>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold">{time(t.eta_at)}</p>
              <p className="text-xs text-muted-foreground">{t.destination} · ETA</p>
            </div>
          </div>

          {t.amenities?.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {t.amenities.map((a) => (
                <span key={a} className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium">
                  {a}
                </span>
              ))}
            </div>
          )}

          {(t.driver_name || t.conductor_name || t.is_permanent || t.distance_km) && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
              {t.driver_name && (
                <span className="inline-flex items-center gap-1 rounded bg-secondary/70 px-2 py-0.5 font-medium text-foreground">
                  <UserCheck className="size-3 text-primary" /> Driver: {t.driver_name}
                </span>
              )}
              {t.conductor_name && (
                <span className="inline-flex items-center gap-1 rounded bg-secondary/70 px-2 py-0.5">
                  Conductor: {t.conductor_name}
                </span>
              )}
              {t.is_permanent && (
                <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-0.5 text-primary font-medium">
                  <Repeat className="size-3" /> Fixed weekly schedule
                </span>
              )}
              {t.distance_km && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-3" /> {t.distance_km} km
                </span>
              )}
            </div>
          )}

          <p className="mt-2 text-xs text-muted-foreground">
            {day(t.depart_at)} · {t.pickups.length || 1} boarding point
            {t.pickups.length > 1 ? "s" : ""} · {t.dropoffs.length || 1} drop-off point
            {t.dropoffs.length > 1 ? "s" : ""}
          </p>
        </div>

        <div className="flex flex-row items-center justify-between gap-3 border-t pt-3 md:flex-col md:items-end md:border-l md:border-t-0 md:pl-5 md:pt-0">
          <div className="md:text-right">
            <p className="text-xs text-muted-foreground">
              {t.matched_pickup_name &&
                t.matched_dropoff_name &&
                (t.matched_pickup_name !== t.origin || t.matched_dropoff_name !== t.destination)
                ? `${t.matched_pickup_name} → ${t.matched_dropoff_name}`
                : "from"}
            </p>
            <p className="text-2xl font-bold text-accent">{kwacha(t.segment_price ?? t.price)}</p>
            <p
              className={`text-xs ${t.seats_left < 10 ? "font-bold text-destructive" : "text-muted-foreground"
                }`}
            >
              {full ? "Sold out" : `${t.seats_left} of ${t.seats_total} seats left`}
            </p>
          </div>
          {full ? (
            <span className="rounded-xl bg-muted px-5 py-3 text-sm font-bold text-muted-foreground">
              Sold out
            </span>
          ) : (
            <Link
              to="/trip/$id"
              params={{ id: t.id }}
              search={{
                ...(returnTripId ? { returnTrip: returnTripId } : {}),
                ...(t.matched_pickup_seq && t.matched_dropoff_seq
                  ? { pickupSeq: t.matched_pickup_seq, dropoffSeq: t.matched_dropoff_seq }
                  : {}),
              }}
              className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground"
            >
              Select seats
            </Link>
          )}
        </div>
      </div>

      <button
        onClick={() => setOpen(!open)}
        className="w-full border-t bg-muted/50 px-5 py-2 text-left text-sm font-semibold text-primary"
      >
        {open ? "Hide" : "Show"} boarding & drop-off points
      </button>
      {open && (
        <div className="grid gap-4 px-5 py-4 text-sm sm:grid-cols-2">
          <div>
            <p className="mb-1 font-bold">Boarding points</p>
            {(t.pickups.length ? t.pickups : ["Main bus station"]).map((p) => (
              <p key={p}>• {p}</p>
            ))}
          </div>
          <div>
            <p className="mb-1 font-bold">Drop-off points</p>
            {(t.dropoffs.length ? t.dropoffs : ["Main bus station"]).map((p) => (
              <p key={p}>• {p}</p>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}






// DEPRECATED 

// import { createFileRoute, Link } from "@tanstack/react-router";
// import { useQuery } from "@tanstack/react-query";
// import { useState } from "react";
// import { BusFront, Gauge, MapPin, Navigation, Repeat, ShieldCheck, Star, UserCheck } from "lucide-react";
// import { BusSearch } from "@/components/bus-search";
// import { useSession } from "@/hooks/use-session";
// import { operatorService } from "@/services/operator.service";
// import { tripsService, type SearchTrip } from "@/services/trips.service";
// import { day, duration, kwacha, liveLabel, lusakaHour, time, BUS_TYPES } from "@/lib/bus";

// type Search = { from: string; to: string; date: string; returnDate?: string };

// export const Route = createFileRoute("/buses")({
//   validateSearch: (s: Record<string, unknown>): Search => ({
//     from: typeof s["from"] === "string" ? s["from"] : "",
//     to: typeof s["to"] === "string" ? s["to"] : "",
//     date: typeof s["date"] === "string" ? s["date"] : "",
//     ...(typeof s["returnDate"] === "string" && s["returnDate"]
//       ? { returnDate: s["returnDate"] }
//       : {}),
//   }),
//   head: () => ({
//     meta: [
//       { property: "og:type", content: "website" },
//       { name: "twitter:card", content: "summary_large_image" },
//       { title: "Search buses — Trip Agent" },
//       {
//         name: "description",
//         content: "Compare intercity bus departures, arrival times, prices and seats left across Zambia.",
//       },
//       { property: "og:title", content: "Search buses — Trip Agent" },
//       { property: "og:description", content: "Compare intercity buses across Zambia." },
//     ],
//   }),
//   component: Buses,
// });

// const SLOTS = [
//   { key: "morning", label: "Before 12:00", test: (h: number) => h < 12 },
//   { key: "afternoon", label: "12:00 – 18:00", test: (h: number) => h >= 12 && h < 18 },
//   { key: "night", label: "After 18:00", test: (h: number) => h >= 18 },
// ];

// function Buses() {
//   const { user } = useSession();
//   const isOperatorPortal = user?.operatorRole === "owner" || user?.operatorRole === "dispatcher";
//   const [showPublicSearch, setShowPublicSearch] = useState(false);

//   if (isOperatorPortal && !showPublicSearch) {
//     return <OperatorFleetView onTogglePublic={() => setShowPublicSearch(true)} />;
//   }

//   return (
//     <TravellerBusSearch
//       {...(isOperatorPortal ? { onBackToFleet: () => setShowPublicSearch(false) } : {})}
//     />
//   );
// }

// function OperatorFleetView({ onTogglePublic }: { onTogglePublic: () => void }) {
//   const q = useQuery({
//     queryKey: ["operator-fleet"],
//     refetchInterval: 30_000,
//     queryFn: () => operatorService.getFleet(),
//   });

//   const fleet = q.data ?? [];
//   const totalKm = fleet.reduce((sum, b) => sum + b.total_km, 0);
//   const completedTrips = fleet.reduce((sum, b) => sum + b.completed_trips, 0);
//   const activeNow = fleet.reduce((sum, b) => sum + b.active_trips, 0);

//   return (
//     <main className="mx-auto max-w-6xl px-4 py-10">
//       <div className="flex flex-wrap items-end justify-between gap-3">
//         <div>
//           <p className="text-xs font-bold uppercase text-accent">Operator Fleet Operations</p>
//           <h1 className="mt-1 text-3xl font-semibold">Fleet Buses &amp; Activity Logs</h1>
//           <p className="mt-1 text-sm text-muted-foreground">
//             Live bus deployment, completed trips, distance covered, and assigned driver/conductor status.
//           </p>
//         </div>
//         <div className="flex gap-2">
//           <button
//             type="button"
//             onClick={onTogglePublic}
//             className="rounded-full border px-4 py-2 text-xs font-semibold"
//           >
//             Preview passenger search
//           </button>
//           <Link
//             to="/operator"
//             className="rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
//           >
//             Open dispatch &amp; new trip
//           </Link>
//         </div>
//       </div>

//       <div className="mt-6 grid gap-3 sm:grid-cols-4">
//         <div className="rounded-2xl bg-secondary p-4">
//           <p className="text-xs uppercase text-muted-foreground">Fleet vehicles</p>
//           <p className="text-2xl font-bold">{fleet.length}</p>
//         </div>
//         <div className="rounded-2xl bg-secondary p-4">
//           <p className="text-xs uppercase text-muted-foreground">Active / en route</p>
//           <p className="text-2xl font-bold">{activeNow}</p>
//         </div>
//         <div className="rounded-2xl bg-secondary p-4">
//           <p className="text-xs uppercase text-muted-foreground">Trips completed</p>
//           <p className="text-2xl font-bold">{completedTrips}</p>
//         </div>
//         <div className="rounded-2xl bg-secondary p-4">
//           <p className="text-xs uppercase text-muted-foreground">Distance logged</p>
//           <p className="text-2xl font-bold">{totalKm.toLocaleString()} km</p>
//         </div>
//       </div>

//       <div className="mt-8 space-y-4">
//         {q.isLoading && <p className="text-muted-foreground">Loading fleet status…</p>}
//         {!q.isLoading && fleet.length === 0 && (
//           <div className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">
//             No fleet activity logged yet. Create a trip under <Link to="/operator" className="underline">Dashboard</Link> with your bus plate/name and distance (km).
//           </div>
//         )}
//         {fleet.map((b) => (
//           <article key={b.bus_key} className="rounded-2xl border bg-card p-5 space-y-4">
//             <div className="flex flex-wrap items-start justify-between gap-3">
//               <div>
//                 <div className="flex flex-wrap items-center gap-2">
//                   <BusFront className="size-5 text-primary" />
//                   <h2 className="font-display text-xl font-semibold">{b.bus_name}</h2>
//                   <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-bold">
//                     {b.bus_type} · {b.seats_total} seats ({b.seat_layout})
//                   </span>
//                 </div>
//                 <p className="mt-1 text-sm text-muted-foreground">
//                   {b.current_route ? `Current/Last route: ${b.current_route}` : "No route history"}
//                   {b.current_depart_at ? ` · ${day(b.current_depart_at)} ${time(b.current_depart_at)}` : ""}
//                 </p>
//                 <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
//                   <span className="inline-flex items-center gap-1">
//                     <UserCheck className="size-3.5 text-primary" />
//                     Driver: <strong>{b.current_driver_name || "Unassigned"}</strong>
//                   </span>
//                   {b.current_conductor_name && (
//                     <span>Conductor: <strong>{b.current_conductor_name}</strong></span>
//                   )}
//                   <span className="inline-flex items-center gap-1">
//                     <Gauge className="size-3.5 text-primary" />
//                     <strong>{b.total_km.toLocaleString()} km</strong> logged ·{" "}
//                     <strong>{b.completed_trips}</strong> completed ·{" "}
//                     <strong>{b.scheduled_trips}</strong> upcoming
//                   </span>
//                 </div>
//               </div>
//               <div className="text-right">
//                 <span className="inline-block rounded-full bg-primary/10 px-3 py-1 text-xs font-bold uppercase text-primary">
//                   {liveLabel(b.current_status)}
//                 </span>
//                 {b.gps_latitude !== null && b.gps_longitude !== null && b.gps_updated_at && (
//                   <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-emerald-700">
//                     <Navigation className="size-3" /> GPS {time(b.gps_updated_at)}
//                     {b.telemetry_speed_kmh !== null ? ` · ${Math.round(b.telemetry_speed_kmh)} km/h` : ""}
//                   </p>
//                 )}
//               </div>
//             </div>

//             {b.recent_trips.length > 0 && (
//               <details className="rounded-xl bg-background p-3 text-xs">
//                 <summary className="cursor-pointer font-semibold text-primary">
//                   Bus activity log ({b.recent_trips.length} recent trips · {b.total_seats_sold} total seats booked)
//                 </summary>
//                 <div className="mt-3 overflow-x-auto">
//                   <table className="w-full text-left">
//                     <thead className="border-b text-[11px] uppercase text-muted-foreground">
//                       <tr>
//                         <th className="py-1.5 pr-3">Route</th>
//                         <th className="py-1.5 pr-3">Departure</th>
//                         <th className="py-1.5 pr-3">Crew</th>
//                         <th className="py-1.5 pr-3">Distance</th>
//                         <th className="py-1.5 pr-3">Seats</th>
//                         <th className="py-1.5">Status</th>
//                       </tr>
//                     </thead>
//                     <tbody>
//                       {b.recent_trips.map((rt) => (
//                         <tr key={rt.id} className="border-t">
//                           <td className="py-1.5 pr-3 font-medium">{rt.origin} → {rt.destination}</td>
//                           <td className="py-1.5 pr-3 text-muted-foreground">{day(rt.depart_at)} {time(rt.depart_at)}</td>
//                           <td className="py-1.5 pr-3">
//                             {rt.driver_name || "—"}{rt.conductor_name ? ` / ${rt.conductor_name}` : ""}
//                           </td>
//                           <td className="py-1.5 pr-3">{rt.distance_km ? `${rt.distance_km} km` : "—"}</td>
//                           <td className="py-1.5 pr-3">{rt.seats_sold}/{b.seats_total}</td>
//                           <td className="py-1.5 font-semibold">{liveLabel(rt.live_status)}</td>
//                         </tr>
//                       ))}
//                     </tbody>
//                   </table>
//                 </div>
//               </details>
//             )}
//           </article>
//         ))}
//       </div>
//     </main>
//   );
// }

// function TravellerBusSearch({ onBackToFleet }: { onBackToFleet?: () => void }) {
//   const s = Route.useSearch();
//   const [sort, setSort] = useState<"time" | "price">("time");
//   const [slots, setSlots] = useState<string[]>([]);
//   const [types, setTypes] = useState<string[]>([]);
//   const [selectedReturnId, setSelectedReturnId] = useState("");

//   const q = useQuery({
//     queryKey: ["search", s.from, s.to, s.date],
//     queryFn: () => tripsService.search({ from: s.from, to: s.to, date: s.date }),
//   });

//   const returnQ = useQuery({
//     queryKey: ["search-return", s.to, s.from, s.returnDate],
//     enabled: Boolean(s.returnDate),
//     queryFn: () =>
//       tripsService.search({ from: s.to, to: s.from, date: s.returnDate ?? "" }),
//   });

//   const toggle = (arr: string[], v: string, set: (x: string[]) => void) =>
//     set(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

//   let list = (q.data ?? []).filter(
//     (t) =>
//       (slots.length === 0 || SLOTS.some((sl) => slots.includes(sl.key) && sl.test(lusakaHour(t.depart_at)))) &&
//       (types.length === 0 || types.includes(t.bus_type)),
//   );
//   list = [...list].sort((a, b) =>
//     sort === "price" ? Number(a.price) - Number(b.price) : a.depart_at.localeCompare(b.depart_at),
//   );

//   return (
//     <main className="mx-auto max-w-6xl px-4 py-8">
//       {onBackToFleet && (
//         <div className="mb-3 flex justify-end">
//           <button type="button" onClick={onBackToFleet} className="text-xs font-semibold text-primary underline">
//             ← Back to Operator Fleet View
//           </button>
//         </div>
//       )}
//       <BusSearch initial={s} compact />

//       {s.returnDate && (
//         <div className="mt-4 rounded-xl border bg-secondary/60 p-4 text-sm">
//           <p className="font-bold">
//             Round-trip selected · Return leg ({s.to || "Destination"} → {s.from || "Origin"} on{" "}
//             {day(`${s.returnDate}T12:00:00+02:00`)})
//           </p>
//           {returnQ.isLoading ? (
//             <p className="mt-1 text-xs text-muted-foreground">Finding return buses…</p>
//           ) : (returnQ.data ?? []).length === 0 ? (
//             <p className="mt-1 text-xs text-muted-foreground">
//               No return departures found for that date — you can still book your outbound leg now.
//             </p>
//           ) : (
//             <select
//               aria-label="Choose return bus"
//               value={selectedReturnId}
//               onChange={(e) => setSelectedReturnId(e.target.value)}
//               className="input mt-2 max-w-xl"
//             >
//               <option value="">Optional: pair a return trip at checkout</option>
//               {(returnQ.data ?? []).map((rt) => (
//                 <option key={rt.id} value={rt.id}>
//                   {rt.operator_name} · {time(rt.depart_at)} → {time(rt.eta_at)} · {kwacha(rt.price)} ({rt.seats_left} left)
//                 </option>
//               ))}
//             </select>
//           )}
//         </div>
//       )}

//       <div className="mt-6 grid gap-6 md:grid-cols-[220px_1fr]">
//         <aside className="space-y-5 text-sm">
//           <div>
//             <p className="mb-2 font-bold">Sort by</p>
//             {(["time", "price"] as const).map((k) => (
//               <label key={k} className="flex items-center gap-2 py-1">
//                 <input type="radio" checked={sort === k} onChange={() => setSort(k)} />
//                 {k === "time" ? "Earliest departure" : "Lowest price"}
//               </label>
//             ))}
//           </div>
//           <div>
//             <p className="mb-2 font-bold">Departure time</p>
//             {SLOTS.map((sl) => (
//               <label key={sl.key} className="flex items-center gap-2 py-1">
//                 <input
//                   type="checkbox"
//                   checked={slots.includes(sl.key)}
//                   onChange={() => toggle(slots, sl.key, setSlots)}
//                 />
//                 {sl.label}
//               </label>
//             ))}
//           </div>
//           <div>
//             <p className="mb-2 font-bold">Bus type</p>
//             {BUS_TYPES.map((t) => (
//               <label key={t} className="flex items-center gap-2 py-1">
//                 <input
//                   type="checkbox"
//                   checked={types.includes(t)}
//                   onChange={() => toggle(types, t, setTypes)}
//                 />
//                 {t}
//               </label>
//             ))}
//           </div>
//         </aside>

//         <section className="space-y-4">
//           <p className="text-sm text-muted-foreground">
//             {q.data ? `${list.length} bus${list.length === 1 ? "" : "es"} found` : ""}
//           </p>
//           <h1 className="text-2xl font-semibold">
//             {s.from || "Anywhere"} → {s.to || "Anywhere"}{" "}
//             {s.date && (
//               <span className="text-base font-normal text-muted-foreground">
//                 · {day(s.date + "T12:00:00+02:00")}
//               </span>
//             )}
//           </h1>
//           {q.isLoading && <p>Finding buses…</p>}
//           {q.error && <p className="text-destructive">Couldn't load buses. Please try again.</p>}
//           {!q.isLoading && list.length === 0 && (
//             <p className="rounded-2xl bg-secondary p-6 text-muted-foreground">
//               No buses found for this search. Try another date or leave the date empty.
//             </p>
//           )}
//           {list.map((t) => (
//             <TripCard key={t.id} t={t} {...(selectedReturnId ? { returnTripId: selectedReturnId } : {})} />
//           ))}
//         </section>
//       </div>
//     </main>
//   );
// }

// function TripCard({ t, returnTripId }: { t: SearchTrip; returnTripId?: string }) {
//   const [open, setOpen] = useState(false);
//   const full = t.seats_left <= 0;

//   return (
//     <article className="overflow-hidden rounded-2xl border bg-card transition hover:shadow-sm">
//       <div className="grid gap-4 p-5 md:grid-cols-[1fr_auto]">
//         <div>
//           <div className="flex flex-wrap items-center gap-2">
//             <p className="font-display text-lg">{t.operator_name}</p>
//             <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold">
//               {t.bus_type}
//             </span>
//             <span
//               className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
//                 t.service_mode === "enroute_segmented"
//                   ? "bg-primary/10 text-primary"
//                   : "bg-muted text-muted-foreground"
//               }`}
//             >
//               {t.service_mode === "enroute_segmented"
//                 ? `Enroute · ${t.stops_count ?? 2} stops`
//                 : "Direct Express"}
//             </span>
//             {t.seat_layout && (
//               <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
//                 {t.seat_layout}
//               </span>
//             )}
//             {t.bus_name && <span className="text-xs text-muted-foreground">{t.bus_name}</span>}
//             {t.rating_avg !== null && (
//               <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
//                 <Star className="size-3 fill-amber-500 text-amber-500" />
//                 {t.rating_avg} ({t.rating_count})
//               </span>
//             )}
//             {t.on_time_pct !== null && (
//               <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
//                 <ShieldCheck className="size-3" /> {t.on_time_pct}% on-time
//               </span>
//             )}
//           </div>

//           <div className="mt-3 flex items-center gap-4">
//             <div>
//               <p className="text-2xl font-bold">{time(t.depart_at)}</p>
//               <p className="text-xs text-muted-foreground">{t.origin}</p>
//             </div>
//             <div className="flex-1 border-t border-dashed text-center text-xs text-muted-foreground">
//               <span className="relative -top-2 bg-card px-2">{duration(t.depart_at, t.eta_at)}</span>
//             </div>
//             <div className="text-right">
//               <p className="text-2xl font-bold">{time(t.eta_at)}</p>
//               <p className="text-xs text-muted-foreground">{t.destination} · ETA</p>
//             </div>
//           </div>

//           {t.amenities?.length > 0 && (
//             <div className="mt-2.5 flex flex-wrap gap-1.5">
//               {t.amenities.map((a) => (
//                 <span key={a} className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium">
//                   {a}
//                 </span>
//               ))}
//             </div>
//           )}

//           {(t.driver_name || t.conductor_name || t.is_permanent || t.distance_km) && (
//             <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
//               {t.driver_name && (
//                 <span className="inline-flex items-center gap-1 rounded bg-secondary/70 px-2 py-0.5 font-medium text-foreground">
//                   <UserCheck className="size-3 text-primary" /> Driver: {t.driver_name}
//                 </span>
//               )}
//               {t.conductor_name && (
//                 <span className="inline-flex items-center gap-1 rounded bg-secondary/70 px-2 py-0.5">
//                   Conductor: {t.conductor_name}
//                 </span>
//               )}
//               {t.is_permanent && (
//                 <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-0.5 text-primary font-medium">
//                   <Repeat className="size-3" /> Fixed weekly schedule
//                 </span>
//               )}
//               {t.distance_km && (
//                 <span className="inline-flex items-center gap-1">
//                   <MapPin className="size-3" /> {t.distance_km} km
//                 </span>
//               )}
//             </div>
//           )}

//           <p className="mt-2 text-xs text-muted-foreground">
//             {day(t.depart_at)} · {t.pickups.length || 1} boarding point
//             {t.pickups.length > 1 ? "s" : ""} · {t.dropoffs.length || 1} drop-off point
//             {t.dropoffs.length > 1 ? "s" : ""}
//           </p>
//         </div>

//         <div className="flex flex-row items-center justify-between gap-3 border-t pt-3 md:flex-col md:items-end md:border-l md:border-t-0 md:pl-5 md:pt-0">
//           <div className="md:text-right">
//             <p className="text-xs text-muted-foreground">
//               {t.matched_pickup_name &&
//               t.matched_dropoff_name &&
//               (t.matched_pickup_name !== t.origin || t.matched_dropoff_name !== t.destination)
//                 ? `${t.matched_pickup_name} → ${t.matched_dropoff_name}`
//                 : "from"}
//             </p>
//             <p className="text-2xl font-bold text-accent">{kwacha(t.segment_price ?? t.price)}</p>
//             <p
//               className={`text-xs ${
//                 t.seats_left < 10 ? "font-bold text-destructive" : "text-muted-foreground"
//               }`}
//             >
//               {full ? "Sold out" : `${t.seats_left} of ${t.seats_total} seats left`}
//             </p>
//           </div>
//           {full ? (
//             <span className="rounded-xl bg-muted px-5 py-3 text-sm font-bold text-muted-foreground">
//               Sold out
//             </span>
//           ) : (
//             <Link
//               to="/trip/$id"
//               params={{ id: t.id }}
//               search={{
//                 ...(returnTripId ? { returnTrip: returnTripId } : {}),
//                 ...(t.matched_pickup_seq && t.matched_dropoff_seq
//                   ? { pickupSeq: t.matched_pickup_seq, dropoffSeq: t.matched_dropoff_seq }
//                   : {}),
//               }}
//               className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground"
//             >
//               Select seats
//             </Link>
//           )}
//         </div>
//       </div>

//       <button
//         onClick={() => setOpen(!open)}
//         className="w-full border-t bg-muted/50 px-5 py-2 text-left text-sm font-semibold text-primary"
//       >
//         {open ? "Hide" : "Show"} boarding & drop-off points
//       </button>
//       {open && (
//         <div className="grid gap-4 px-5 py-4 text-sm sm:grid-cols-2">
//           <div>
//             <p className="mb-1 font-bold">Boarding points</p>
//             {(t.pickups.length ? t.pickups : ["Main bus station"]).map((p) => (
//               <p key={p}>• {p}</p>
//             ))}
//           </div>
//           <div>
//             <p className="mb-1 font-bold">Drop-off points</p>
//             {(t.dropoffs.length ? t.dropoffs : ["Main bus station"]).map((p) => (
//               <p key={p}>• {p}</p>
//             ))}
//           </div>
//         </div>
//       )}
//     </article>
//   );
// }
