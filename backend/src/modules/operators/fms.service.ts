import { inflateRawSync } from "node:zlib";
import { withDbContext } from "../../db/client.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../middleware/error-handler.js";
import { invalidateTripCaches } from "../trips/trips.service.js";
import { cascadeTripStatusToParcels } from "../parcels/parcels.service.js";

export type FleetVehicleStatus =
    | "AVAILABLE"
    | "ASSIGNED"
    | "AT_DEPARTURE_STATION"
    | "EN_ROUTE"
    | "ARRIVED"
    | "IN_MAINTENANCE";

export type TripFmsStatus =
    | "UNASSIGNED"
    | "ASSIGNED"
    | "AT_DEPARTURE_STATION"
    | "EN_ROUTE"
    | "ARRIVED"
    | "CANCELLED";

export interface BulkVehiclePreviewRow {
    rowIndex: number;
    plate_number: string;
    make_model: string;
    year_of_manufacture: number | null;
    seat_capacity: number;
    seat_layout_code: string;
    initial_odometer_km: number;
    initial_engine_hours: number;
    service_interval_km: number;
    current_terminal_code?: string | null;
    insurance_issued_at?: string | null;
    insurance_expires_at?: string | null;
    road_tax_issued_at?: string | null;
    road_tax_expires_at?: string | null;
    fitness_issued_at?: string | null;
    fitness_expires_at?: string | null;
    notes: string | null;
    valid: boolean;
    errors: string[];
}

type TxClient = Parameters<Parameters<typeof withDbContext>[1]>[0];

const ALLOWED_LAYOUTS: Record<string, { leftCols: number; rightCols: number }> = {
    "2x2": { leftCols: 2, rightCols: 2 },
    "2x1": { leftCols: 2, rightCols: 1 },
    "3x2": { leftCols: 3, rightCols: 2 },
    "1x1": { leftCols: 1, rightCols: 1 },
};

function parseCsvRows(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                field += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ",") {
            row.push(field.trim());
            field = "";
        } else if (ch === "\n") {
            row.push(field.trim());
            if (row.some((cell) => cell !== "")) rows.push(row);
            row = [];
            field = "";
        } else if (ch !== "\r") {
            field += ch;
        }
    }
    row.push(field.trim());
    if (row.some((cell) => cell !== "")) rows.push(row);
    return rows;
}

function extractZipEntries(buf: Buffer): Map<string, Buffer> {
    const entries = new Map<string, Buffer>();
    let offset = 0;
    while (offset + 30 < buf.length) {
        if (buf.readUInt32LE(offset) !== 0x04034b50) break;
        const compression = buf.readUInt16LE(offset + 8);
        const compSize = buf.readUInt32LE(offset + 18);
        const nameLen = buf.readUInt16LE(offset + 26);
        const extraLen = buf.readUInt16LE(offset + 28);
        const nameStart = offset + 30;
        const dataStart = nameStart + nameLen + extraLen;
        const name = buf.subarray(nameStart, nameStart + nameLen).toString("utf8");
        const rawData = buf.subarray(dataStart, dataStart + compSize);

        if (compression === 0) {
            entries.set(name, rawData);
        } else if (compression === 8 && compSize > 0) {
            try {
                entries.set(name, inflateRawSync(rawData));
            } catch {
                // Ignore corrupted/streamed optional parts
            }
        }
        offset = dataStart + compSize;
    }
    return entries;
}

function parseXlsxRows(buf: Buffer): string[][] {
    const files = extractZipEntries(buf);
    const sheetXml = files.get("xl/worksheets/sheet1.xml")?.toString("utf8");
    if (!sheetXml) {
        throw new BadRequestError("Invalid .xlsx workbook: xl/worksheets/sheet1.xml missing");
    }

    const sharedXml = files.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
    const sharedStrings: string[] = [];
    const siMatches = sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
        const parts = [...(m[1] ?? "").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) =>
            (t[1] ?? "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"),
        );
        sharedStrings.push(parts.join(""));
    }

    const colIndexFromRef = (ref: string): number => {
        const letters = ref.replace(/[0-9]/g, "").toUpperCase();
        let idx = 0;
        for (let i = 0; i < letters.length; i++) {
            idx = idx * 26 + (letters.charCodeAt(i) - 64);
        }
        return Math.max(0, idx - 1);
    };

    const rows: string[][] = [];
    for (const rowMatch of sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
        const rowArr: string[] = [];
        for (const cMatch of (rowMatch[1] ?? "").matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
            const attrs = cMatch[1] ?? "";
            const body = cMatch[2] ?? "";
            const refMatch = attrs.match(/\br="([A-Z0-9]+)"/i);
            const typeMatch = attrs.match(/\bt="([^"]+)"/i);
            const colIdx = refMatch ? colIndexFromRef(refMatch[1]!) : rowArr.length;
            const valMatch = body.match(/<v[^>]*>([\s\S]*?)<\/v>/);
            const inlineMatch = body.match(/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/);
            let val = "";
            if (typeMatch?.[1] === "s" && valMatch) {
                val = sharedStrings[Number(valMatch[1])] ?? "";
            } else if (inlineMatch) {
                val = inlineMatch[1] ?? "";
            } else if (valMatch) {
                val = valMatch[1] ?? "";
            }
            while (rowArr.length <= colIdx) rowArr.push("");
            rowArr[colIdx] = val.trim();
        }
        if (rowArr.some((x) => x !== "")) rows.push(rowArr);
    }
    return rows;
}

export async function previewBulkFleetFile(
    userId: string,
    operatorId: string,
    input: { fileName: string; base64Content: string },
) {
    const buf = Buffer.from(input.base64Content, "base64");
    const lower = input.fileName.toLowerCase();
    const rawRows = lower.endsWith(".xlsx")
        ? parseXlsxRows(buf)
        : parseCsvRows(buf.toString("utf8").replace(/^\uFEFF/, ""));

    if (rawRows.length < 2) {
        throw new BadRequestError("Upload must contain a header row and at least one vehicle row");
    }

    const header = rawRows[0]!.map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, "_"));
    const colIdx = (name: string) => header.indexOf(name);

    return withDbContext({ role: "authenticated", userId }, async (tx) => {
        const existingRows = await tx<{ plate: string }[]>`
          SELECT upper(trim(registration_no)) AS plate
          FROM public.vehicles
          WHERE operator_id = ${operatorId}::uuid
        `;
        const dbPlates = new Set(existingRows.map((r: { plate: string }) => r.plate));
        const seenBatch = new Set<string>();
        const results: BulkVehiclePreviewRow[] = [];

        for (let i = 1; i < rawRows.length; i++) {
            const cells = rawRows[i]!;
            const getVal = (name: string, fallbackIdx: number) => {
                const idx = colIdx(name);
                return (cells[idx >= 0 ? idx : fallbackIdx] ?? "").trim();
            };

            const plate = getVal("plate_number", 0).toUpperCase().replace(/\s+/g, "");
            const makeModel = getVal("make_model", 1);
            const yearStr = getVal("year_of_manufacture", 2);
            const seatsStr = getVal("seat_capacity", 3);
            const layout = getVal("seat_layout_code", 4) || "2x2";
            const odoStr = getVal("initial_odometer_km", 5) || "0";
            const engStr = getVal("initial_engine_hours", 6) || "0";
            const svcStr = getVal("service_interval_km", 7) || "10000";
            const insIssued = getVal("insurance_issued_at", 8) || null;
            const insExpiry = getVal("insurance_expires_at", 9) || null;
            const taxIssued = getVal("road_tax_issued_at", 10) || null;
            const taxExpiry = getVal("road_tax_expires_at", 11) || null;
            const fitIssued = getVal("fitness_issued_at", 12) || null;
            const fitExpiry = getVal("fitness_expires_at", 13) || null;
            const notes = getVal("notes", 14) || getVal("notes_identifiers", 14) || null;

            const isValidDate = (d: string | null) => !d || /^\d{4}-\d{2}-\d{2}$/.test(d);

            const errors: string[] = [];
            if (!plate || plate.length < 3) errors.push("Missing/invalid plate_number");
            if (dbPlates.has(plate)) errors.push("Plate already exists in your fleet");
            if (seenBatch.has(plate)) errors.push("Duplicate plate inside uploaded file");
            if (!makeModel) errors.push("Missing make_model");

            const year = yearStr ? Number(yearStr) : null;
            if (year !== null && (!Number.isInteger(year) || year < 1970 || year > 2100)) {
                errors.push("Invalid year_of_manufacture");
            }

            const seats = Number(seatsStr);
            if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
                errors.push("seat_capacity must be 1..100");
            }

            if (!ALLOWED_LAYOUTS[layout]) {
                errors.push(`Unsupported seat_layout_code '${layout}' (use 2x2, 2x1, 3x2, or 1x1)`);
            }

            const odo = Number(odoStr);
            const eng = Number(engStr);
            const svc = Number(svcStr);
            if (!Number.isFinite(odo) || odo < 0) errors.push("initial_odometer_km must be >= 0");
            if (!Number.isFinite(eng) || eng < 0) errors.push("initial_engine_hours must be >= 0");
            if (!Number.isFinite(svc) || svc <= 0) errors.push("service_interval_km must be > 0");
            if (!isValidDate(insIssued) || !isValidDate(insExpiry)) errors.push("Insurance dates must be YYYY-MM-DD");
            if (!isValidDate(taxIssued) || !isValidDate(taxExpiry)) errors.push("Road tax dates must be YYYY-MM-DD");
            if (!isValidDate(fitIssued) || !isValidDate(fitExpiry)) errors.push("Fitness dates must be YYYY-MM-DD");

            if (plate) seenBatch.add(plate);

            results.push({
                rowIndex: i + 1,
                plate_number: plate,
                make_model: makeModel,
                year_of_manufacture: year,
                seat_capacity: Number.isFinite(seats) ? seats : 0,
                seat_layout_code: layout,
                initial_odometer_km: Number.isFinite(odo) ? odo : 0,
                initial_engine_hours: Number.isFinite(eng) ? eng : 0,
                service_interval_km: Number.isFinite(svc) ? svc : 10000,
                insurance_issued_at: insIssued,
                insurance_expires_at: insExpiry,
                road_tax_issued_at: taxIssued,
                road_tax_expires_at: taxExpiry,
                fitness_issued_at: fitIssued,
                fitness_expires_at: fitExpiry,
                notes,
                valid: errors.length === 0,
                errors,
            });
        }

        return {
            rows: results,
            validCount: results.filter((r) => r.valid).length,
            errorCount: results.filter((r) => !r.valid).length,
        };
    });
}

export async function commitBulkFleetRows(
    userId: string,
    operatorId: string,
    rows: BulkVehiclePreviewRow[],
): Promise<{ insertedCount: number }> {
    const validRows = rows.filter((r) => r.valid);
    if (validRows.length === 0) {
        throw new BadRequestError("No valid vehicle rows to import");
    }

    return withDbContext({ role: "authenticated", userId }, async (tx) => {
        let inserted = 0;
        for (const r of validRows) {
            const dims = ALLOWED_LAYOUTS[r.seat_layout_code] ?? { leftCols: 2, rightCols: 2 };
            const seatConfig = JSON.stringify({ leftCols: dims.leftCols, rightCols: dims.rightCols, tiers: [] });
            await tx`
        INSERT INTO public.vehicles (
          operator_id, registration_no, fleet_name, make_model, year_of_manufacture,
          bus_type, seats_total, seat_layout, seat_config,
          current_odometer_km, engine_hours, service_interval_km, last_service_odometer_km,
          insurance_issued_at, insurance_expires_at,
          road_tax_issued_at, road_tax_expires_at,
          fitness_issued_at, fitness_expires_at,
          notes, fleet_status
        )
        VALUES (
          ${operatorId}::uuid,
          ${r.plate_number.trim().toUpperCase()},
          ${r.plate_number.trim().toUpperCase()},
          ${r.make_model},
          ${r.year_of_manufacture},
          ${r.make_model},
          ${r.seat_capacity},
          ${r.seat_layout_code},
          ${seatConfig}::text::jsonb,
          ${r.initial_odometer_km},
          ${r.initial_engine_hours},
          ${r.service_interval_km},
          ${r.initial_odometer_km},
          ${r.insurance_issued_at || null}::date,
          ${r.insurance_expires_at || null}::date,
          ${r.road_tax_issued_at || null}::date,
          ${r.road_tax_expires_at || null}::date,
          ${r.fitness_issued_at || null}::date,
          ${r.fitness_expires_at || null}::date,
          ${r.notes},
          'AVAILABLE'
        )
      `;
            inserted += 1;
        }
        return { insertedCount: inserted };
    });
}

/** Hard conflict & maintenance lock checks before assigning a vehicle or crew member to a trip window */
export async function assertFmsAssignmentLocksTx(
    tx: TxClient,
    params: {
        operatorId: string;
        departAtIso: string;
        etaAtIso: string;
        excludeTripId?: string | null;
        vehicleId?: string | null;
        driverUserId?: string | null;
        conductorUserId?: string | null;
    },
) {
    if (params.vehicleId) {
        const vRows = await tx<{ registration_no: string; fleet_status: string }[]>`
      SELECT registration_no, fleet_status
      FROM public.vehicles
      WHERE id = ${params.vehicleId}::uuid AND operator_id = ${params.operatorId}::uuid
      LIMIT 1
    `;
        const v = vRows[0];
        if (!v) throw new NotFoundError("Selected vehicle not found in your fleet");
        if (v.fleet_status === "IN_MAINTENANCE") {
            throw new BadRequestError(`Bus ${v.registration_no} is currently IN_MAINTENANCE and locked from assignments`);
        }

        const busConflicts = await tx<{ id: string; origin: string; destination: string; depart_at: string }[]>`
      SELECT id, origin, destination, depart_at
      FROM public.trips
      WHERE operator_id = ${params.operatorId}::uuid
        AND vehicle_id = ${params.vehicleId}::uuid
        AND status IN ('scheduled', 'draft')
        AND fms_status NOT IN ('ARRIVED', 'CANCELLED')
        AND (${params.excludeTripId ?? null}::uuid IS NULL OR id <> ${params.excludeTripId ?? null}::uuid)
        AND tstzrange(depart_at - interval '30 minutes', eta_at + interval '30 minutes', '[]')
            && tstzrange(${params.departAtIso}::timestamptz, ${params.etaAtIso}::timestamptz, '[]')
      LIMIT 1
    `;
        if (busConflicts[0]) {
            throw new BadRequestError(
                `Bus ${v.registration_no} is already scheduled on overlapping route ${busConflicts[0].origin} → ${busConflicts[0].destination}`,
            );
        }
    }

    if (params.driverUserId) {
        const drvConflicts = await tx<{ id: string; origin: string; destination: string }[]>`
      SELECT id, origin, destination
      FROM public.trips
      WHERE operator_id = ${params.operatorId}::uuid
        AND driver_user_id = ${params.driverUserId}::uuid
        AND status IN ('scheduled', 'draft')
        AND fms_status NOT IN ('ARRIVED', 'CANCELLED')
        AND (${params.excludeTripId ?? null}::uuid IS NULL OR id <> ${params.excludeTripId ?? null}::uuid)
        AND tstzrange(depart_at - interval '30 minutes', eta_at + interval '30 minutes', '[]')
            && tstzrange(${params.departAtIso}::timestamptz, ${params.etaAtIso}::timestamptz, '[]')
      LIMIT 1
    `;
        if (drvConflicts[0]) {
            throw new BadRequestError(
                `Selected driver already has an overlapping trip (${drvConflicts[0].origin} → ${drvConflicts[0].destination})`,
            );
        }
    }

    if (params.conductorUserId) {
        const condConflicts = await tx<{ id: string; origin: string; destination: string }[]>`
      SELECT id, origin, destination
      FROM public.trips
      WHERE operator_id = ${params.operatorId}::uuid
        AND conductor_user_id = ${params.conductorUserId}::uuid
        AND status IN ('scheduled', 'draft')
        AND fms_status NOT IN ('ARRIVED', 'CANCELLED')
        AND (${params.excludeTripId ?? null}::uuid IS NULL OR id <> ${params.excludeTripId ?? null}::uuid)
        AND tstzrange(depart_at - interval '30 minutes', eta_at + interval '30 minutes', '[]')
            && tstzrange(${params.departAtIso}::timestamptz, ${params.etaAtIso}::timestamptz, '[]')
      LIMIT 1
    `;
        if (condConflicts[0]) {
            throw new BadRequestError(
                `Selected conductor already has an overlapping trip (${condConflicts[0].origin} → ${condConflicts[0].destination})`,
            );
        }
    }
}

export async function listFmsVehiclesWithActiveTrips(userId: string, operatorId: string) {
    return withDbContext({ role: "authenticated", userId }, async (tx) => {
        const vehicles = await tx<{
            id: string;
            operator_id: string;
            registration_no: string;
            fleet_name: string | null;
            make_model: string | null;
            year_of_manufacture: number | null;
            bus_type: string;
            seats_total: number;
            seat_layout: string;
            seat_config: unknown;
            amenities: string[];
            fleet_status: FleetVehicleStatus;
            current_odometer_km: string | number;
            engine_hours: string | number;
            service_interval_km: string | number;
            last_service_odometer_km: string | number;
            current_terminal_code: string | null;
            insurance_issued_at: string | null;
            insurance_expires_at: string | null;
            road_tax_issued_at: string | null;
            road_tax_expires_at: string | null;
            fitness_issued_at: string | null;
            fitness_expires_at: string | null;
            vin_chassis: string | null;
            notes: string | null;
            active: boolean;
            active_trip: unknown;
        }[]>`
      SELECT
        v.*,
        (
          SELECT jsonb_build_object(
            'id', t.id,
            'origin', t.origin,
            'destination', t.destination,
            'depart_at', t.depart_at,
            'eta_at', t.eta_at,
            'fms_status', t.fms_status,
            'delay_minutes', t.delay_minutes,
            'driver_name', nullif(trim(dp.full_name), ''),
            'conductor_name', nullif(trim(cp.full_name), '')
          )
          FROM public.trips t
          LEFT JOIN public.profiles dp ON dp.id = t.driver_user_id
          LEFT JOIN public.profiles cp ON cp.id = t.conductor_user_id
          WHERE t.vehicle_id = v.id
            AND t.status IN ('scheduled', 'draft')
            AND t.fms_status IN ('ASSIGNED', 'AT_DEPARTURE_STATION', 'EN_ROUTE')
          ORDER BY t.depart_at ASC
          LIMIT 1
        ) AS active_trip
      FROM public.vehicles v
      WHERE v.operator_id = ${operatorId}::uuid
      ORDER BY v.registration_no ASC
    `;

        return vehicles.map((v: {
            id: string;
            operator_id: string;
            registration_no: string;
            fleet_name: string | null;
            make_model: string | null;
            year_of_manufacture: number | null;
            bus_type: string;
            seats_total: number;
            seat_layout: string;
            seat_config: unknown;
            amenities: string[];
            fleet_status: FleetVehicleStatus;
            current_odometer_km: string | number;
            engine_hours: string | number;
            service_interval_km: string | number;
            last_service_odometer_km: string | number;
            current_terminal_code: string | null;
            insurance_issued_at: string | null;
            insurance_expires_at: string | null;
            road_tax_issued_at: string | null;
            road_tax_expires_at: string | null;
            fitness_issued_at: string | null;
            fitness_expires_at: string | null;
            vin_chassis: string | null;
            notes: string | null;
            active: boolean;
            active_trip: unknown;
        }) => ({
            ...v,
            current_odometer_km: Number(v.current_odometer_km),
            engine_hours: Number(v.engine_hours),
            service_interval_km: Number(v.service_interval_km),
            last_service_odometer_km: Number(v.last_service_odometer_km),
        }));
    });
}

export async function swapTripBusAtomic(
    userId: string,
    operatorId: string,
    input: { tripId: string; newVehicleId: string; reasonCode: string; notes?: string },
) {
    const res = await withDbContext({ role: "authenticated", userId }, async (tx) => {
        const tRows = await tx<{
            id: string;
            operator_id: string;
            vehicle_id: string | null;
            depart_at: string;
            eta_at: string;
            fms_status: string;
        }[]>`
      SELECT id, operator_id, vehicle_id, depart_at, eta_at, fms_status
      FROM public.trips
      WHERE id = ${input.tripId}::uuid AND operator_id = ${operatorId}::uuid
      FOR UPDATE
    `;
        const trip = tRows[0];
        if (!trip) throw new NotFoundError("Trip not found");
        if (trip.fms_status === "EN_ROUTE" || trip.fms_status === "ARRIVED") {
            throw new BadRequestError("Cannot swap bus after departure");
        }

        await assertFmsAssignmentLocksTx(tx, {
            operatorId,
            departAtIso: trip.depart_at,
            etaAtIso: trip.eta_at,
            excludeTripId: trip.id,
            vehicleId: input.newVehicleId,
        });

        const newVehRows = await tx<{
            id: string;
            registration_no: string;
            make_model: string | null;
            bus_type: string;
            seats_total: number;
            seat_layout: string;
            seat_config: unknown;
            amenities: string[];
        }[]>`
      SELECT id, registration_no, make_model, bus_type, seats_total, seat_layout, seat_config, amenities
      FROM public.vehicles
      WHERE id = ${input.newVehicleId}::uuid AND operator_id = ${operatorId}::uuid
      FOR UPDATE
    `;
        const newVeh = newVehRows[0];
        if (!newVeh) throw new NotFoundError("Replacement vehicle not found");

        const maxSeatRows = await tx<{ max_seat: number }[]>`
      SELECT coalesce(max(seat_no), 0)::int AS max_seat
      FROM public.seat_allocations
      WHERE trip_id = ${trip.id}::uuid AND allocation_status IN ('held', 'confirmed')
    `;
        const maxSeat = maxSeatRows[0]?.max_seat ?? 0;
        if (newVeh.seats_total < maxSeat) {
            throw new BadRequestError(
                `Replacement bus ${newVeh.registration_no} only has ${newVeh.seats_total} seats, but seat #${maxSeat} is already booked/blocked`,
            );
        }

        await tx`
      UPDATE public.trips
      SET vehicle_id = ${newVeh.id}::uuid,
          bus_name = ${newVeh.registration_no},
          bus_type = ${newVeh.make_model || newVeh.bus_type},
          seats_total = ${newVeh.seats_total},
          seat_layout = ${newVeh.seat_layout},
          seat_config = ${JSON.stringify(newVeh.seat_config)}::text::jsonb,
          amenities = ${newVeh.amenities}
      WHERE id = ${trip.id}::uuid
    `;

        await tx`
      UPDATE public.vehicles SET fleet_status = 'ASSIGNED', updated_at = now()
      WHERE id = ${newVeh.id}::uuid AND fleet_status = 'AVAILABLE'
    `;

        await tx`
      INSERT INTO public.bus_status_audit_logs (
        operator_id, vehicle_id, trip_id, from_status, to_status,
        is_override, reason_code, notes, actor_user_id, actor_role
      )
      VALUES (
        ${operatorId}::uuid, ${newVeh.id}::uuid, ${trip.id}::uuid,
        'AVAILABLE', 'ASSIGNED', true, ${input.reasonCode},
        ${input.notes ?? `Swapped onto trip ${trip.id}`}, ${userId}::uuid, 'operator'
      )
    `;

        return { ok: true as const, swappedToPlate: newVeh.registration_no };
    });

    await invalidateTripCaches(input.tripId);
    return res;
}

export async function executeCrewFmsTransition(
    userId: string,
    input: {
        tripId: string;
        targetState: "AT_DEPARTURE_STATION" | "EN_ROUTE" | "ARRIVED";
        idempotencyKey: string;
        deviceTimestamp: string;
        startOdometerKm?: number;
        endOdometerKm?: number;
        tapLatitude?: number | null;
        tapLongitude?: number | null;
    },
): Promise<{ ok: true; varianceFlagged: boolean }> {
    const res = await withDbContext({ role: "service_role" }, async (tx) => {
        const dup = await tx<{ id: string }[]>`
      SELECT id FROM public.bus_status_audit_logs WHERE idempotency_key = ${input.idempotencyKey} LIMIT 1
    `;
        if (dup[0]) {
            return { ok: true as const, varianceFlagged: false };
        }

        const tRows = await tx<{
            id: string;
            operator_id: string;
            vehicle_id: string | null;
            driver_user_id: string | null;
            conductor_user_id: string | null;
            origin_dispatcher_id: string | null;
            destination_dispatcher_id: string | null;
            halfway_handed_over_at: string | null;
            depart_at: string;
            depart_date_zm: string;
            today_zm: string;
            origin: string;
            destination: string;
            distance_km: string | number | null;
            fms_status: TripFmsStatus;
            start_odometer_km: string | number | null;
            vehicle_odo: string | number | null;
            vehicle_fleet_status: string | null;
        }[]>`
      SELECT
        t.id, t.operator_id, t.vehicle_id, t.driver_user_id, t.conductor_user_id,
        t.origin_dispatcher_id, t.destination_dispatcher_id, t.halfway_handed_over_at,
        t.depart_at,
        to_char(t.depart_at AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD') AS depart_date_zm,
        to_char(now() AT TIME ZONE 'Africa/Lusaka', 'YYYY-MM-DD') AS today_zm,
        t.origin, t.destination, t.distance_km, t.fms_status, t.start_odometer_km,
        v.current_odometer_km AS vehicle_odo,
        v.fleet_status AS vehicle_fleet_status
      FROM public.trips t
      LEFT JOIN public.vehicles v ON v.id = t.vehicle_id
      WHERE t.id = ${input.tripId}::uuid
      FOR UPDATE OF t
    `;
        const trip = tRows[0];
        if (!trip) throw new NotFoundError("Trip not found");

        const memRows = await tx<{ role: string }[]>`
      SELECT role::text FROM public.operator_members
      WHERE operator_id = ${trip.operator_id}::uuid AND user_id = ${userId}::uuid
      LIMIT 1
    `;
        const memberRole = memRows[0]?.role;
        if (!memberRole) throw new ForbiddenError("Not authorized for this operator trip");

        // Block any operational transitions on a bus locked in maintenance
        if (trip.vehicle_fleet_status === "IN_MAINTENANCE") {
            throw new BadRequestError("This bus is currently locked IN_MAINTENANCE. Swap the bus or resolve maintenance first.");
        }

        // Only assigned staff can update status, and strictly for same-day (or already EN_ROUTE) trips
        const isAssigned =
            trip.driver_user_id === userId ||
            trip.conductor_user_id === userId ||
            trip.origin_dispatcher_id === userId ||
            trip.destination_dispatcher_id === userId;
        if (memberRole !== "owner" && !isAssigned) {
            throw new ForbiddenError("You can only change status for trips assigned to you");
        }
        const departMs = Date.parse(trip.depart_at);
        const diffMs = departMs - Date.now();
        // Allow same calendar day in Lusaka OR within the active 6h pre-departure / 24h post-departure window
        // (covers early-morning trips e.g. 02:30 checked across midnight or from different viewer timezones).
        const inActiveWindow =
            trip.depart_date_zm === trip.today_zm ||
            trip.fms_status === "AT_DEPARTURE_STATION" ||
            trip.fms_status === "EN_ROUTE" ||
            (Number.isFinite(diffMs) && diffMs <= 6 * 3600_000 && diffMs >= -24 * 3600_000);
        if (memberRole !== "owner" && !inActiveWindow) {
            throw new BadRequestError("You can only change status for today's departures");
        }

        // When dispatchers are assigned, drivers only update intermediate stops (advance_trip_stop),
        // not the departure/en-route/arrived terminal status.
        if (memberRole === "driver" && (trip.origin_dispatcher_id || trip.destination_dispatcher_id)) {
            throw new ForbiddenError("Departure, boarding, and arrival statuses are managed by the assigned Dispatcher. Use intermediate stop controls for enroute stops.");
        }

        // Dual-dispatcher control boundaries:
        // Origin dispatcher controls AT_DEPARTURE_STATION & EN_ROUTE.
        // Destination dispatcher controls ARRIVED (after halfway handover).
        if (memberRole === "dispatcher" && trip.origin_dispatcher_id && trip.destination_dispatcher_id) {
            if ((input.targetState === "AT_DEPARTURE_STATION" || input.targetState === "EN_ROUTE") && trip.origin_dispatcher_id !== userId) {
                throw new ForbiddenError("Only the assigned Origin Dispatcher can manage departure station and boarding status");
            }
            if (input.targetState === "ARRIVED" && trip.destination_dispatcher_id !== userId) {
                throw new ForbiddenError("Only the assigned Destination Dispatcher can mark arrival");
            }
        }

        const prev = trip.fms_status;
        let varianceFlagged = false;
        let variancePct: number | null = null;
        let odoLogged: number | null = null;

        if (input.targetState === "AT_DEPARTURE_STATION") {
            if (prev !== "ASSIGNED" && prev !== "UNASSIGNED") {
                throw new BadRequestError(`Invalid transition from ${prev} to AT_DEPARTURE_STATION`);
            }
            await tx`
        UPDATE public.trips
        SET fms_status = 'AT_DEPARTURE_STATION',
            station_arrived_at = ${input.deviceTimestamp}::timestamptz,
            live_status = 'boarding'
        WHERE id = ${trip.id}::uuid
      `;
            if (trip.vehicle_id) {
                await tx`UPDATE public.vehicles SET fleet_status = 'AT_DEPARTURE_STATION' WHERE id = ${trip.vehicle_id}::uuid`;
            }
        } else if (input.targetState === "EN_ROUTE") {
            if (prev !== "AT_DEPARTURE_STATION" && prev !== "ASSIGNED") {
                throw new BadRequestError(`Must check in at departure station before departing (${prev})`);
            }
            if (input.startOdometerKm === undefined) {
                throw new BadRequestError("start_odometer_km is required to start trip");
            }
            const vehOdo = trip.vehicle_odo !== null ? Number(trip.vehicle_odo) : 0;
            if (input.startOdometerKm < vehOdo) {
                throw new BadRequestError(
                    `Start odometer (${input.startOdometerKm} km) cannot be less than bus current odometer (${vehOdo} km)`,
                );
            }
            odoLogged = input.startOdometerKm;

            await tx`
        UPDATE public.trips
        SET fms_status = 'EN_ROUTE',
            start_odometer_km = ${input.startOdometerKm},
            active_started_at = coalesce(active_started_at, ${input.deviceTimestamp}::timestamptz),
            live_status = 'departed'
        WHERE id = ${trip.id}::uuid
      `;
            if (trip.vehicle_id) {
                await tx`
          UPDATE public.vehicles
          SET fleet_status = 'EN_ROUTE',
              current_odometer_km = greatest(current_odometer_km, ${input.startOdometerKm})
          WHERE id = ${trip.vehicle_id}::uuid
        `;
            }
        } else {
            // ARRIVED
            if (prev !== "EN_ROUTE") {
                throw new BadRequestError(`Trip must be EN_ROUTE before marking ARRIVED (${prev})`);
            }
            if (input.endOdometerKm === undefined) {
                throw new BadRequestError("end_odometer_km is required upon arrival");
            }
            const startOdo = trip.start_odometer_km !== null ? Number(trip.start_odometer_km) : 0;
            if (input.endOdometerKm < startOdo) {
                throw new BadRequestError(
                    `End odometer (${input.endOdometerKm} km) cannot be less than start odometer (${startOdo} km)`,
                );
            }
            const actualKm = Number((input.endOdometerKm - startOdo).toFixed(2));
            const plannedKm = trip.distance_km !== null ? Number(trip.distance_km) : null;
            if (plannedKm && plannedKm > 0) {
                variancePct = Number((((actualKm - plannedKm) / plannedKm) * 100).toFixed(2));
                if (Math.abs(variancePct) > 10) {
                    varianceFlagged = true;
                    await tx`
            INSERT INTO public.discrepancies (
              kind, severity, title, description, operator_id, trip_id, created_by
            )
            VALUES (
              'telemetry',
              'medium',
              ${`Odometer variance (${variancePct}%) on ${trip.origin} -> ${trip.destination}`},
              ${`Actual logged ${actualKm} km vs planned ${plannedKm} km.`},
              ${trip.operator_id}::uuid,
              ${trip.id}::uuid,
              ${userId}::uuid
            )
          `;
                }
            }
            odoLogged = input.endOdometerKm;

            await tx`
        UPDATE public.trips
        SET fms_status = 'ARRIVED',
            end_odometer_km = ${input.endOdometerKm},
            actual_distance_km = ${actualKm},
            odometer_variance_flagged = ${varianceFlagged},
            odometer_variance_pct = ${variancePct},
            active_ended_at = ${input.deviceTimestamp}::timestamptz,
            live_status = 'arrived'
        WHERE id = ${trip.id}::uuid
      `;
            if (trip.vehicle_id) {
                await tx`
          UPDATE public.vehicles
          SET fleet_status = 'AVAILABLE',
              current_odometer_km = ${input.endOdometerKm},
              updated_at = now()
          WHERE id = ${trip.vehicle_id}::uuid
        `;
            }
        }

        await tx`
      INSERT INTO public.bus_status_audit_logs (
        operator_id, vehicle_id, trip_id, from_status, to_status,
        odometer_km, idempotency_key, device_timestamp,
        tap_latitude, tap_longitude, actor_user_id, actor_role
      )
      VALUES (
        ${trip.operator_id}::uuid, ${trip.vehicle_id}::uuid, ${trip.id}::uuid,
        ${prev}, ${input.targetState},
        ${odoLogged}, ${input.idempotencyKey}, ${input.deviceTimestamp}::timestamptz,
        ${input.tapLatitude ?? null}, ${input.tapLongitude ?? null},
        ${userId}::uuid, ${memberRole}
      )
    `;

        return { ok: true as const, varianceFlagged };
    });

    await invalidateTripCaches(input.tripId);
    if (input.targetState === "EN_ROUTE" || input.targetState === "ARRIVED") {
        cascadeTripStatusToParcels(input.tripId, input.targetState).catch((err) => {
            console.warn("[parcels] cascade from FMS transition failed:", err);
        });
    }
    return res;
}

export async function getWeeklyBusDecisionReport(
    userId: string,
    operatorId: string,
    startDate: string,
) {
    const startIso = `${startDate}T00:00:00+02:00`;
    const endDateObj = new Date(new Date(startIso).getTime() + 6 * 86400_000);
    const endDate = endDateObj.toLocaleDateString("en-CA", { timeZone: "Africa/Lusaka" });
    const endIso = `${endDate}T23:59:59+02:00`;

    return withDbContext({ role: "authenticated", userId }, async (tx) => {
        const vehicles = await tx<{
            id: string;
            registration_no: string;
            make_model: string | null;
            seats_total: number;
        }[]>`
      SELECT id, registration_no, make_model, seats_total
      FROM public.vehicles
      WHERE operator_id = ${operatorId}::uuid
      ORDER BY registration_no ASC
    `;

        const tripStats = await tx<{
            vehicle_id: string;
            trips_completed: number;
            total_km: string | number;
            driving_hours: string | number;
            station_hours: string | number;
            capacity_offered: number;
            tickets_sold: number;
            gross_revenue: string | number;
            otp_eligible: number;
            otp_on_time: number;
        }[]>`
          SELECT
            t.vehicle_id,
            count(*) FILTER (WHERE t.fms_status = 'ARRIVED' OR t.live_status = 'arrived')::int AS trips_completed,
            coalesce(sum(coalesce(t.actual_distance_km, t.distance_km, 0)) FILTER (WHERE t.fms_status = 'ARRIVED' OR t.live_status = 'arrived'), 0) AS total_km,
            coalesce(sum(EXTRACT(EPOCH FROM (t.active_ended_at - t.active_started_at)) / 3600.0) FILTER (WHERE t.active_started_at IS NOT NULL AND t.active_ended_at IS NOT NULL), 0) AS driving_hours,
            coalesce(sum(EXTRACT(EPOCH FROM (t.active_started_at - t.station_arrived_at)) / 3600.0) FILTER (WHERE t.station_arrived_at IS NOT NULL AND t.active_started_at IS NOT NULL), 0) AS station_hours,
            coalesce(sum(t.seats_total) FILTER (WHERE t.status <> 'cancelled'), 0)::int AS capacity_offered,
            coalesce(sum((SELECT coalesce(sum(b.seats), 0) FROM public.bus_bookings b WHERE b.trip_id = t.id AND b.status <> 'cancelled')), 0)::int AS tickets_sold,
            coalesce(sum((SELECT coalesce(sum(b.total), 0) FROM public.bus_bookings b WHERE b.trip_id = t.id AND b.status <> 'cancelled' AND b.payment_status = 'paid')), 0) AS gross_revenue,
            count(*) FILTER (WHERE t.fms_status = 'ARRIVED' OR t.live_status = 'arrived')::int AS otp_eligible,
            count(*) FILTER (WHERE (t.fms_status = 'ARRIVED' OR t.live_status = 'arrived') AND t.delay_minutes <= 15)::int AS otp_on_time
          FROM public.trips t
          WHERE t.operator_id = ${operatorId}::uuid
            AND t.vehicle_id IS NOT NULL
            AND t.depart_at BETWEEN ${startIso}::timestamptz AND ${endIso}::timestamptz
          GROUP BY t.vehicle_id
        `;

        const maintStats = await tx<{
            vehicle_id: string;
            maint_hours: string | number;
            maint_cost: string | number;
        }[]>`
          SELECT
            vehicle_id,
            coalesce(sum(EXTRACT(EPOCH FROM (coalesce(resolved_at, now()) - started_at)) / 3600.0), 0) AS maint_hours,
            coalesce(sum(cost_zmw), 0) AS maint_cost
          FROM public.maintenance_records
          WHERE operator_id = ${operatorId}::uuid
            AND started_at <= ${endIso}::timestamptz
            AND coalesce(resolved_at, now()) >= ${startIso}::timestamptz
          GROUP BY vehicle_id
        `;

        // const tMap = new Map<string, { vehicle_id: string; total_km: string | number; trips_completed: number; driving_hours: string | number; station_hours: string | number; capacity_offered: number; tickets_sold: number; gross_revenue: string | number; otp_eligible: number; otp_on_time: number }>(
        //     tripStats.map((s: { vehicle_id: string }) => [s.vehicle_id, s])
        // );
        // const mMap = new Map<string, { vehicle_id: string; maint_hours: string | number; maint_cost: string | number }>(
        //     maintStats.map((m: { vehicle_id: string }) => [m.vehicle_id, m])
        // );
        const tMap = new Map(
            tripStats.map((s) => [s.vehicle_id, s] as const),
        );
        const mMap = new Map(
            maintStats.map((m) => [m.vehicle_id, m] as const),
        );


        const kms = vehicles.map((v: { id: string }) => Number(tMap.get(v.id)?.total_km ?? 0));
        const fleetAvgKm = kms.length > 0 ? kms.reduce((a: number, b: number) => a + b, 0) / kms.length : 0;

        const rows = vehicles.map((v: { id: string; registration_no: string; make_model: string | null; seats_total: number }) => {
            const ts = tMap.get(v.id);
            const ms = mMap.get(v.id);
            const totalKm = Number(ts?.total_km ?? 0);
            const grossRev = Number(ts?.gross_revenue ?? 0);
            const maintCost = Number(ms?.maint_cost ?? 0);
            const cap = ts?.capacity_offered ?? 0;
            const sold = ts?.tickets_sold ?? 0;
            const elig = ts?.otp_eligible ?? 0;
            const onTime = ts?.otp_on_time ?? 0;

            return {
                vehicle_id: v.id,
                plate_number: v.registration_no,
                make_model: v.make_model,
                seat_capacity: v.seats_total,
                total_km: Number(totalKm.toFixed(1)),
                delta_vs_fleet_avg_km: Number((totalKm - fleetAvgKm).toFixed(1)),
                trips_completed: ts?.trips_completed ?? 0,
                driving_hours: Number(Number(ts?.driving_hours ?? 0).toFixed(1)),
                station_hours: Number(Number(ts?.station_hours ?? 0).toFixed(1)),
                maintenance_downtime_hours: Number(Number(ms?.maint_hours ?? 0).toFixed(1)),
                tickets_sold: sold,
                capacity_offered: cap,
                load_factor_pct: cap > 0 ? Number(((sold / cap) * 100).toFixed(1)) : 0,
                gross_revenue_zmw: Number(grossRev.toFixed(2)),
                maintenance_cost_zmw: Number(maintCost.toFixed(2)),
                net_unit_economics_zmw: Number((grossRev - maintCost).toFixed(2)),
                otp_pct: elig > 0 ? Math.round((onTime / elig) * 100) : null,
            };
        });

        return { startDate, endDate, fleetAverageKm: Number(fleetAvgKm.toFixed(1)), rows };
    });
}

const WEEK_MINUTES = 7 * 1440;
const TURNAROUND_BUFFER_MIN = 30;

function parseTimeToMinutes(hhmm: string): number {
    const [hStr = "0", mStr = "0"] = hhmm.split(":");
    return Number(hStr) * 60 + Number(mStr);
}

function formatEndClock(startMin: number, durationMin: number): string {
    const total = ((startMin + durationMin) % 1440 + 1440) % 1440;
    const hh = String(Math.floor(total / 60)).padStart(2, "0");
    const mm = String(total % 60).padStart(2, "0");
    return `${hh}:${mm}`;
}

function weeklyRangesOverlap(
    startA: number,
    durA: number,
    startB: number,
    durB: number,
    bufferMin = TURNAROUND_BUFFER_MIN,
): boolean {
    const a0 = startA - bufferMin;
    const a1 = startA + durA + bufferMin;
    for (const shift of [-WEEK_MINUTES, 0, WEEK_MINUTES]) {
        const b0 = startB + shift - bufferMin;
        const b1 = startB + shift + durB + bufferMin;
        if (a0 < b1 && b0 < a1) return true;
    }
    return false;
}

export interface VehicleWindowConflict {
    kind: "maintenance" | "schedule" | "trip";
    label: string;
}

/**
 * Checks which operator vehicles conflict with a recurring weekly slot
 * (weekday 1=Mon..7=Sun, local departure HH:MM, durationMinutes) including
 * a 30-minute turnaround buffer and overnight/Sunday->Monday wrap-around.
 */
export async function findWeeklyVehicleConflictsTx(
    tx: TxClient,
    params: {
        operatorId: string;
        dayOfWeek: number;
        departTimeLocal: string;
        durationMinutes: number;
        excludeTemplateId?: string | null;
        vehicleId?: string | null;
    },
): Promise<Map<string, VehicleWindowConflict>> {
    const conflicts = new Map<string, VehicleWindowConflict>();
    const targetStart = (params.dayOfWeek - 1) * 1440 + parseTimeToMinutes(params.departTimeLocal);
    const targetDur = Math.max(15, params.durationMinutes);

    // 1. Vehicles locked in maintenance
    const maintRows = await tx<{ id: string; registration_no: string }[]>`
      SELECT id, registration_no
      FROM public.vehicles
      WHERE operator_id = ${params.operatorId}::uuid
        AND fleet_status = 'IN_MAINTENANCE'
        AND (${params.vehicleId ?? null}::uuid IS NULL OR id = ${params.vehicleId ?? null}::uuid)
    `;
    for (const m of maintRows) {
        conflicts.set(m.id, {
            kind: "maintenance",
            label: `Bus ${m.registration_no} is IN_MAINTENANCE and locked from assignments`,
        });
    }

    // 2. Conflicting active weekday schedule assignments (other templates, or other days of same overnight template)
    const dayRows = await tx<{
        vehicle_id: string;
        schedule_template_id: string;
        day_of_week: number;
        origin: string;
        destination: string;
        depart_time_local: string;
        duration_minutes: number;
    }[]>`
      SELECT
        da.vehicle_id,
        da.schedule_template_id,
        da.day_of_week,
        st.origin,
        st.destination,
        st.depart_time_local,
        st.duration_minutes
      FROM public.schedule_template_day_assignments da
      JOIN public.schedule_templates st ON st.id = da.schedule_template_id
      WHERE st.operator_id = ${params.operatorId}::uuid
        AND st.active = true
        AND da.active = true
        AND da.vehicle_id IS NOT NULL
        AND (${params.vehicleId ?? null}::uuid IS NULL OR da.vehicle_id = ${params.vehicleId ?? null}::uuid)
        AND NOT (
          ${params.excludeTemplateId ?? null}::uuid IS NOT NULL
          AND da.schedule_template_id = ${params.excludeTemplateId ?? null}::uuid
          AND da.day_of_week = ${params.dayOfWeek}
        )
    `;
    const dayNames = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    for (const row of dayRows) {
        if (conflicts.has(row.vehicle_id)) continue;
        const rowMinOfDay = parseTimeToMinutes(row.depart_time_local);
        const rowStart = (row.day_of_week - 1) * 1440 + rowMinOfDay;
        if (weeklyRangesOverlap(targetStart, targetDur, rowStart, row.duration_minutes)) {
            const endClock = formatEndClock(rowMinOfDay, row.duration_minutes);
            conflicts.set(row.vehicle_id, {
                kind: "schedule",
                label: `Assigned on ${dayNames[row.day_of_week] ?? ""} · ${row.origin} → ${row.destination} (${row.depart_time_local}–${endClock})`,
            });
        }
    }

    // 3. Conflicting upcoming trips (one-off or from another template)
    const tripRows = await tx<{
        vehicle_id: string;
        origin: string;
        destination: string;
        depart_at: string;
        eta_at: string;
        isodow: number;
        depart_min: number;
        duration_min: number;
        depart_label: string;
        eta_label: string;
    }[]>`
      SELECT
        t.vehicle_id,
        t.origin,
        t.destination,
        t.depart_at,
        t.eta_at,
        EXTRACT(ISODOW FROM (t.depart_at AT TIME ZONE 'Africa/Lusaka'))::int AS isodow,
        (
          EXTRACT(HOUR FROM (t.depart_at AT TIME ZONE 'Africa/Lusaka'))::int * 60
          + EXTRACT(MINUTE FROM (t.depart_at AT TIME ZONE 'Africa/Lusaka'))::int
        ) AS depart_min,
        greatest(15, round(EXTRACT(EPOCH FROM (t.eta_at - t.depart_at)) / 60.0)::int) AS duration_min,
        to_char(t.depart_at AT TIME ZONE 'Africa/Lusaka', 'Dy DD Mon HH24:MI') AS depart_label,
        to_char(t.eta_at AT TIME ZONE 'Africa/Lusaka', 'HH24:MI') AS eta_label
      FROM public.trips t
      WHERE t.operator_id = ${params.operatorId}::uuid
        AND t.vehicle_id IS NOT NULL
        AND t.status IN ('scheduled', 'draft')
        AND t.fms_status NOT IN ('ARRIVED', 'CANCELLED')
        AND t.depart_at > now()
        AND (${params.vehicleId ?? null}::uuid IS NULL OR t.vehicle_id = ${params.vehicleId ?? null}::uuid)
        AND (
          ${params.excludeTemplateId ?? null}::uuid IS NULL
          OR t.schedule_template_id IS DISTINCT FROM ${params.excludeTemplateId ?? null}::uuid
        )
    `;
    for (const tr of tripRows) {
        if (conflicts.has(tr.vehicle_id)) continue;
        const trStart = (tr.isodow - 1) * 1440 + tr.depart_min;
        if (weeklyRangesOverlap(targetStart, targetDur, trStart, tr.duration_min)) {
            conflicts.set(tr.vehicle_id, {
                kind: "trip",
                label: `Booked on ${tr.depart_label}–${tr.eta_label} · ${tr.origin} → ${tr.destination}`,
            });
        }
    }

    return conflicts;
}

export interface CrewWindowConflict {
    kind: "inactive" | "schedule" | "trip";
    label: string;
}

/**
 * Checks which operator drivers/conductors conflict with a recurring weekly slot
 * (weekday 1=Mon..7=Sun, local departure HH:MM, durationMinutes) including
 * a 30-minute turnaround buffer and overnight/Sunday->Monday wrap-around.
 */
export async function findWeeklyCrewConflictsTx(
    tx: TxClient,
    params: {
        operatorId: string;
        dayOfWeek: number;
        departTimeLocal: string;
        durationMinutes: number;
        excludeTemplateId?: string | null;
        role?: "driver" | "conductor";
        userId?: string | null;
    },
): Promise<Map<string, CrewWindowConflict>> {
    const conflicts = new Map<string, CrewWindowConflict>();
    const targetStart = (params.dayOfWeek - 1) * 1440 + parseTimeToMinutes(params.departTimeLocal);
    const targetDur = Math.max(15, params.durationMinutes);
    const roleFilter = params.role ?? null;

    // 1. Inactive staff (on leave / sick)
    const inactiveRows = await tx<{ user_id: string; full_name: string | null }[]>`
      SELECT m.user_id, p.full_name
      FROM public.operator_members m
      LEFT JOIN public.profiles p ON p.id = m.user_id
      WHERE m.operator_id = ${params.operatorId}::uuid
        AND m.is_active = false
        AND (${roleFilter}::text IS NULL OR m.role::text = ${roleFilter})
        AND (${params.userId ?? null}::uuid IS NULL OR m.user_id = ${params.userId ?? null}::uuid)
    `;
    for (const row of inactiveRows) {
        conflicts.set(row.user_id, {
            kind: "inactive",
            label: "Inactive / On Leave",
        });
    }

    // 2. Conflicting active recurring weekday schedule assignments
    const dayRows = await tx<{
        crew_id: string;
        day_of_week: number;
        origin: string;
        destination: string;
        depart_time_local: string;
        duration_minutes: number;
    }[]>`
      SELECT
        CASE WHEN ${roleFilter} = 'conductor' THEN da.conductor_user_id ELSE da.driver_user_id END AS crew_id,
        da.day_of_week,
        st.origin,
        st.destination,
        st.depart_time_local,
        st.duration_minutes
      FROM public.schedule_template_day_assignments da
      JOIN public.schedule_templates st ON st.id = da.schedule_template_id
      WHERE st.operator_id = ${params.operatorId}::uuid
        AND st.active = true
        AND da.active = true
        AND (
          CASE WHEN ${roleFilter} = 'conductor' THEN da.conductor_user_id ELSE da.driver_user_id END
        ) IS NOT NULL
        AND (
          ${params.userId ?? null}::uuid IS NULL
          OR CASE WHEN ${roleFilter} = 'conductor' THEN da.conductor_user_id ELSE da.driver_user_id END = ${params.userId ?? null}::uuid
        )
        AND NOT (
          ${params.excludeTemplateId ?? null}::uuid IS NOT NULL
          AND da.schedule_template_id = ${params.excludeTemplateId ?? null}::uuid
          AND da.day_of_week = ${params.dayOfWeek}
        )
    `;
    const dayNames = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    for (const row of dayRows) {
        if (!row.crew_id || conflicts.has(row.crew_id)) continue;
        const rowMinOfDay = parseTimeToMinutes(row.depart_time_local);
        const rowStart = (row.day_of_week - 1) * 1440 + rowMinOfDay;
        if (weeklyRangesOverlap(targetStart, targetDur, rowStart, row.duration_minutes)) {
            const endClock = formatEndClock(rowMinOfDay, row.duration_minutes);
            conflicts.set(row.crew_id, {
                kind: "schedule",
                label: `Busy ${dayNames[row.day_of_week] ?? ""} ${row.depart_time_local}–${endClock} (${row.origin} → ${row.destination})`,
            });
        }
    }

    // 3. Conflicting upcoming trips
    const tripRows = await tx<{
        crew_id: string;
        origin: string;
        destination: string;
        isodow: number;
        depart_min: number;
        duration_min: number;
        depart_label: string;
        eta_label: string;
    }[]>`
      SELECT
        CASE WHEN ${roleFilter} = 'conductor' THEN t.conductor_user_id ELSE t.driver_user_id END AS crew_id,
        t.origin,
        t.destination,
        EXTRACT(ISODOW FROM (t.depart_at AT TIME ZONE 'Africa/Lusaka'))::int AS isodow,
        (
          EXTRACT(HOUR FROM (t.depart_at AT TIME ZONE 'Africa/Lusaka'))::int * 60
          + EXTRACT(MINUTE FROM (t.depart_at AT TIME ZONE 'Africa/Lusaka'))::int
        ) AS depart_min,
        greatest(15, round(EXTRACT(EPOCH FROM (t.eta_at - t.depart_at)) / 60.0)::int) AS duration_min,
        to_char(t.depart_at AT TIME ZONE 'Africa/Lusaka', 'Dy DD Mon HH24:MI') AS depart_label,
        to_char(t.eta_at AT TIME ZONE 'Africa/Lusaka', 'HH24:MI') AS eta_label
      FROM public.trips t
      WHERE t.operator_id = ${params.operatorId}::uuid
        AND (
          CASE WHEN ${roleFilter} = 'conductor' THEN t.conductor_user_id ELSE t.driver_user_id END
        ) IS NOT NULL
        AND t.status IN ('scheduled', 'draft')
        AND t.fms_status NOT IN ('ARRIVED', 'CANCELLED')
        AND t.depart_at > now()
        AND (
          ${params.userId ?? null}::uuid IS NULL
          OR CASE WHEN ${roleFilter} = 'conductor' THEN t.conductor_user_id ELSE t.driver_user_id END = ${params.userId ?? null}::uuid
        )
        AND (
          ${params.excludeTemplateId ?? null}::uuid IS NULL
          OR t.schedule_template_id IS DISTINCT FROM ${params.excludeTemplateId ?? null}::uuid
        )
    `;
    for (const tr of tripRows) {
        if (!tr.crew_id || conflicts.has(tr.crew_id)) continue;
        const trStart = (tr.isodow - 1) * 1440 + tr.depart_min;
        if (weeklyRangesOverlap(targetStart, targetDur, trStart, tr.duration_min)) {
            conflicts.set(tr.crew_id, {
                kind: "trip",
                label: `Busy ${tr.depart_label}–${tr.eta_label} (${tr.origin} → ${tr.destination})`,
            });
        }
    }

    return conflicts;
}

export async function findDateWindowCrewConflictsTx(
    tx: TxClient,
    params: {
        operatorId: string;
        departAtIso: string;
        etaAtIso: string;
        excludeTripId?: string | null;
    },
): Promise<Map<string, CrewWindowConflict>> {
    const conflicts = new Map<string, CrewWindowConflict>();

    const inactiveRows = await tx<{ user_id: string }[]>`
      SELECT user_id FROM public.operator_members
      WHERE operator_id = ${params.operatorId}::uuid AND is_active = false
    `;
    for (const r of inactiveRows) {
        conflicts.set(r.user_id, { kind: "inactive", label: "Inactive / On Leave" });
    }

    const tripRows = await tx<{
        crew_id: string;
        origin: string;
        destination: string;
        depart_label: string;
        eta_label: string;
    }[]>`
      SELECT
        crew_id,
        origin,
        destination,
        to_char(depart_at AT TIME ZONE 'Africa/Lusaka', 'Dy DD Mon HH24:MI') AS depart_label,
        to_char(eta_at AT TIME ZONE 'Africa/Lusaka', 'HH24:MI') AS eta_label
      FROM (
        SELECT driver_user_id AS crew_id, origin, destination, depart_at, eta_at, id, operator_id, status, fms_status
        FROM public.trips WHERE driver_user_id IS NOT NULL
        UNION ALL
        SELECT conductor_user_id AS crew_id, origin, destination, depart_at, eta_at, id, operator_id, status, fms_status
        FROM public.trips WHERE conductor_user_id IS NOT NULL
      ) t
      WHERE t.operator_id = ${params.operatorId}::uuid
        AND t.status IN ('scheduled', 'draft')
        AND t.fms_status NOT IN ('ARRIVED', 'CANCELLED')
        AND (${params.excludeTripId ?? null}::uuid IS NULL OR t.id <> ${params.excludeTripId ?? null}::uuid)
        AND tstzrange(t.depart_at - interval '30 minutes', t.eta_at + interval '30 minutes', '[]')
            && tstzrange(${params.departAtIso}::timestamptz, ${params.etaAtIso}::timestamptz, '[]')
    `;
    for (const tr of tripRows) {
        if (!tr.crew_id || conflicts.has(tr.crew_id)) continue;
        conflicts.set(tr.crew_id, {
            kind: "trip",
            label: `Busy ${tr.depart_label}–${tr.eta_label} (${tr.origin} → ${tr.destination})`,
        });
    }
    return conflicts;
}

export async function listFmsVehiclesForScheduleWindow(
    userId: string,
    operatorId: string,
    params: {
        dayOfWeek: number;
        departTimeLocal: string;
        durationMinutes: number;
        excludeTemplateId?: string | null;
    },
) {
    const vehicles = await listFmsVehiclesWithActiveTrips(userId, operatorId);
    const conflictMap = await withDbContext({ role: "authenticated", userId }, async (tx) =>
        findWeeklyVehicleConflictsTx(tx, {
            operatorId,
            dayOfWeek: params.dayOfWeek,
            departTimeLocal: params.departTimeLocal,
            durationMinutes: params.durationMinutes,
            excludeTemplateId: params.excludeTemplateId ?? null,
        }),
    );

    return vehicles.map((v) => {
        const conflict = conflictMap.get(v.id) ?? null;
        return {
            ...v,
            window_available: !conflict,
            window_conflict_kind: conflict?.kind ?? null,
            window_conflict_reason: conflict?.label ?? null,
        };
    });
}