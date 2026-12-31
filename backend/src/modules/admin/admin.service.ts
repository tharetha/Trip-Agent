import { pingRedis } from "../../cache/redis.js";
import { getEnv } from "../../config/env.js";
import { getSql, pingDb, withDbContext } from "../../db/client.js";
import { sweepExpiredBookingHolds } from "../../jobs/hold-sweeper.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../middleware/error-handler.js";
import { getAuthProvidersStatus } from "../auth/auth.service.js";
import { invalidateTripCaches } from "../trips/trips.service.js";

export async function getAdminMe(userId: string, email: string) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    const [profileRows, roleRows] = await Promise.all([
      tx<{ full_name: string | null; job_title: string | null }[]>`
        SELECT full_name, job_title FROM public.profiles WHERE id = ${userId}::uuid LIMIT 1
      `,
      tx<{ role: string }[]>`
        SELECT role::text AS role FROM public.user_roles WHERE user_id = ${userId}::uuid
      `,
    ]);

    return {
      email,
      profile: profileRows[0] ?? null,
      isAdmin: roleRows.some((r) => r.role === "admin"),
    };
  });
}

async function assertAdmin(
  tx: Parameters<Parameters<typeof withDbContext>[1]>[0],
  userId: string,
): Promise<void> {
  const rows = await tx<{ ok: boolean }[]>`
    SELECT public.has_role(${userId}::uuid, 'admin'::public.app_role) AS ok
  `;
  if (!rows[0]?.ok) {
    throw new ForbiddenError("Admin dashboard access required");
  }
}

export async function listOperators(userId: string, page = 0, limit = 50) {
  const offset = page * limit;
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    return tx`
      SELECT
        o.id, o.name, o.phone, o.tpin, o.approved, o.frozen_reason, o.created_at, o.logo_data_url,
        coalesce((SELECT count(*)::int FROM public.trips t WHERE t.operator_id = o.id), 0) AS trip_count,
        coalesce((SELECT count(*)::int FROM public.operator_members m WHERE m.operator_id = o.id), 0) AS staff_count,
        coalesce((SELECT round(avg(r.rating)::numeric, 1) FROM public.trip_ratings r WHERE r.operator_id = o.id), null) AS rating_avg,
        coalesce(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', d.id,
                'doc_label', d.doc_label,
                'file_name', d.file_name,
                'size_bytes', d.size_bytes,
                'status', d.status,
                'admin_notes', d.admin_notes,
                'expires_at', d.expires_at,
                'created_at', d.created_at
              )
              ORDER BY d.created_at ASC
            )
            FROM public.operator_documents d
            WHERE d.operator_id = o.id
          ),
          '[]'::jsonb
        ) AS documents
      FROM public.operators o
      ORDER BY o.approved ASC, o.created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;
  });
}

export async function getOperatorDocumentBinary(userId: string, operatorId: string, docId: string) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    const rows = await tx<{ file_name: string; mime_type: string; file_base64: string }[]>`
      SELECT file_name, mime_type, file_base64
      FROM public.operator_documents
      WHERE id = ${docId}::uuid AND operator_id = ${operatorId}::uuid
      LIMIT 1
    `;
    if (!rows[0]) throw new NotFoundError("Document not found");
    return rows[0];
  });
}

export async function reviewOperatorDocument(
  userId: string,
  operatorId: string,
  docId: string,
  patch: { status: "pending" | "approved" | "rejected"; adminNotes?: string; expiresAt?: string | null },
) {
  if (patch.status === "rejected" && !patch.adminNotes?.trim()) {
    throw new BadRequestError("Please enter a rejection reason so the operator knows what to fix and re-upload.");
  }

  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    const rows = await tx<{ id: string; status: string; doc_label: string }[]>`
      UPDATE public.operator_documents
      SET status = ${patch.status},
          admin_notes = ${patch.status === "approved" ? null : (patch.adminNotes?.trim() ?? null)},
          expires_at = CASE WHEN ${patch.expiresAt !== undefined} THEN ${patch.expiresAt || null}::date ELSE expires_at END,
          reviewed_by = ${userId}::uuid,
          reviewed_at = now()
      WHERE id = ${docId}::uuid AND operator_id = ${operatorId}::uuid
      RETURNING id, status, doc_label
    `;
    if (!rows[0]) throw new NotFoundError("Document not found");

    // Notify operator owner of document decision
    const ownerRows = await tx<{ user_id: string }[]>`
      SELECT user_id FROM public.operator_members
      WHERE operator_id = ${operatorId}::uuid AND role = 'owner'
      ORDER BY created_at ASC LIMIT 1
    `;
    if (ownerRows[0] && (patch.status === "approved" || patch.status === "rejected")) {
      const title =
        patch.status === "approved"
          ? `Document verified: ${rows[0].doc_label}`
          : `Document rejected: ${rows[0].doc_label}`;
      const body =
        patch.status === "approved"
          ? `Your document "${rows[0].doc_label}" has been approved by Admin.`
          : `Your document "${rows[0].doc_label}" was rejected. Reason: ${patch.adminNotes?.trim()}. Please re-upload it in your Operator Dashboard.`;
      await tx`
        INSERT INTO public.user_notifications (user_id, kind, title, body, meta)
        VALUES (
          ${ownerRows[0].user_id}::uuid, 'operator_kyc', ${title}, ${body},
          ${JSON.stringify({ docId, status: patch.status, reason: patch.adminNotes?.trim() ?? null })}::text::jsonb
        )
      `;
    }

    return { id: rows[0].id, status: rows[0].status };
  });
}

export async function setOperatorApproved(userId: string, id: string, approved: boolean) {
  const updated = await withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);

    if (approved) {
      const docStats = await tx<{ total: number; approved_cnt: number }[]>`
        SELECT
          count(*)::int AS total,
          count(*) FILTER (WHERE status = 'approved')::int AS approved_cnt
        FROM public.operator_documents
        WHERE operator_id = ${id}::uuid
      `;
      const total = docStats[0]?.total ?? 0;
      const approvedCnt = docStats[0]?.approved_cnt ?? 0;
      if (total === 0) {
        throw new BadRequestError(
          "Cannot approve operator before they upload verification PDF documents. Click View to inspect documents.",
        );
      }
      if (approvedCnt < total) {
        throw new BadRequestError(
          `Cannot approve operator yet: ${approvedCnt}/${total} documents approved. Review and approve every document individually first.`,
        );
      }
    }

    const rows = await tx<{ id: string }[]>`
      UPDATE public.operators
      SET approved = ${approved},
          frozen_reason = CASE WHEN ${approved} THEN NULL ELSE coalesce(frozen_reason, 'pending_verification') END
      WHERE id = ${id}::uuid
      RETURNING id
    `;
    if (!rows[0]) throw new NotFoundError("Operator not found");

    const ownerRows = await tx<{ user_id: string }[]>`
      SELECT user_id FROM public.operator_members
      WHERE operator_id = ${id}::uuid AND role = 'owner'
      ORDER BY created_at ASC LIMIT 1
    `;
    if (ownerRows[0]) {
      await tx`
        INSERT INTO public.user_notifications (user_id, kind, title, body, meta)
        VALUES (
          ${ownerRows[0].user_id}::uuid,
          'operator_kyc',
          ${approved ? "Operator account verified!" : "Operator account hidden / suspended"},
          ${approved
            ? "All verification documents have been approved. Your Trip Agent operator account is now live with a verified badge."
            : "Your operator account has been hidden from public listings. Contact Trip Agent support if needed."},
          ${JSON.stringify({ approved })}::text::jsonb
        )
      `;
    }

    return rows[0];
  });

  await invalidateTripCaches();
  return updated;
}

export async function listTravelBookings(userId: string, page = 0, limit = 50) {
  const offset = page * limit;
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    return tx`
      SELECT id, created_at, kind, origin, destination, depart_date, return_date,
             traveler_name, phone, status, staff_notes
      FROM public.bookings
      ORDER BY created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;
  });
}

export async function updateTravelBooking(
  userId: string,
  id: string,
  patch: { status?: string; staff_notes?: string },
) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    const rows = await tx<{ id: string }[]>`
      UPDATE public.bookings
      SET
        status = COALESCE(${patch.status ?? null}, status),
        staff_notes = COALESCE(${patch.staff_notes ?? null}, staff_notes)
      WHERE id = ${id}::uuid
      RETURNING id
    `;
    if (!rows[0]) throw new NotFoundError("Booking request not found");
    return rows[0];
  });
}

export async function listInquiries(userId: string, page = 0, limit = 50) {
  const offset = page * limit;
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    return tx`
      SELECT id, created_at, name, contact, message, status, staff_notes
      FROM public.inquiries
      ORDER BY created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;
  });
}

export async function updateInquiry(
  userId: string,
  id: string,
  patch: { status?: string; staff_notes?: string },
) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    const rows = await tx<{ id: string }[]>`
      UPDATE public.inquiries
      SET
        status = COALESCE(${patch.status ?? null}, status),
        staff_notes = COALESCE(${patch.staff_notes ?? null}, staff_notes)
      WHERE id = ${id}::uuid
      RETURNING id
    `;
    if (!rows[0]) throw new NotFoundError("Inquiry not found");
    return rows[0];
  });
}

export async function getAdminOverview(userId: string) {
  const feePct = getEnv().PLATFORM_FEE_PCT;
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);

    const [kpiRows, seriesRows, operatorRows] = await Promise.all([
      tx<{
        total_operators: number;
        pending_operators: number;
        total_users: number;
        active_trips: number;
        upcoming_trips: number;
        paid_bookings: number;
        pending_bookings: number;
        gross_revenue: string | number;
        mobile_money_revenue: string | number;
        cash_revenue: string | number;
        avg_rating: string | number | null;
        open_discrepancies: number;
        open_inquiries: number;
        active_promos: number;
      }[]>`
        SELECT
          (SELECT count(*)::int FROM public.operators) AS total_operators,
          (SELECT count(*)::int FROM public.operators WHERE NOT approved) AS pending_operators,
          (SELECT count(*)::int FROM public.profiles) AS total_users,
          (SELECT count(*)::int FROM public.trips WHERE status = 'scheduled' AND live_status IN ('boarding', 'departed')) AS active_trips,
          (SELECT count(*)::int FROM public.trips WHERE status = 'scheduled' AND depart_at > now()) AS upcoming_trips,
          (SELECT count(*)::int FROM public.bus_bookings WHERE payment_status = 'paid' AND status <> 'cancelled') AS paid_bookings,
          (SELECT count(*)::int FROM public.bus_bookings WHERE payment_status = 'pending' AND status = 'booked') AS pending_bookings,
          coalesce((SELECT sum(total) FROM public.bus_bookings WHERE payment_status = 'paid' AND status <> 'cancelled'), 0) AS gross_revenue,
          coalesce((SELECT sum(total) FROM public.bus_bookings WHERE payment_status = 'paid' AND status <> 'cancelled' AND payment_method <> 'cash'), 0) AS mobile_money_revenue,
          coalesce((SELECT sum(total) FROM public.bus_bookings WHERE payment_status = 'paid' AND status <> 'cancelled' AND payment_method = 'cash'), 0) AS cash_revenue,
          (SELECT round(avg(rating)::numeric, 1) FROM public.trip_ratings) AS avg_rating,
          (SELECT count(*)::int FROM public.discrepancies WHERE status <> 'resolved') AS open_discrepancies,
          (SELECT count(*)::int FROM public.inquiries WHERE status IN ('new', 'contacted')) AS open_inquiries,
          (SELECT count(*)::int FROM public.promo_codes WHERE active AND (valid_until IS NULL OR valid_until > now())) AS active_promos
      `,
      tx<{
        day: string;
        bookings: number;
        revenue: string | number;
      }[]>`
        SELECT
          to_char((created_at AT TIME ZONE 'Africa/Lusaka')::date, 'YYYY-MM-DD') AS day,
          count(*)::int AS bookings,
          coalesce(sum(total) FILTER (WHERE payment_status = 'paid' AND status <> 'cancelled'), 0) AS revenue
        FROM public.bus_bookings
        WHERE created_at >= now() - interval '14 days'
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      tx<{
        id: string;
        name: string;
        approved: boolean;
        trips_count: number;
        seats_sold: number;
        gross_revenue: string | number;
        mobile_money_revenue: string | number;
        cash_revenue: string | number;
        rating_avg: string | number | null;
      }[]>`
        SELECT
          o.id,
          o.name,
          o.approved,
          count(DISTINCT t.id)::int AS trips_count,
          coalesce(sum(b.seats) FILTER (WHERE b.status <> 'cancelled'), 0)::int AS seats_sold,
          coalesce(sum(b.total) FILTER (WHERE b.payment_status = 'paid' AND b.status <> 'cancelled'), 0) AS gross_revenue,
          coalesce(sum(b.total) FILTER (WHERE b.payment_status = 'paid' AND b.status <> 'cancelled' AND b.payment_method <> 'cash'), 0) AS mobile_money_revenue,
          coalesce(sum(b.total) FILTER (WHERE b.payment_status = 'paid' AND b.status <> 'cancelled' AND b.payment_method = 'cash'), 0) AS cash_revenue,
          (SELECT round(avg(r.rating)::numeric, 1) FROM public.trip_ratings r WHERE r.operator_id = o.id) AS rating_avg
        FROM public.operators o
        LEFT JOIN public.trips t ON t.operator_id = o.id
        LEFT JOIN public.bus_bookings b ON b.trip_id = t.id
        GROUP BY o.id, o.name, o.approved
        ORDER BY gross_revenue DESC, o.created_at DESC
        LIMIT 25
      `,
    ]);

    const k = kpiRows[0]!;
    const mobileMoney = Number(k.mobile_money_revenue);
    const platformCommission = Number(((mobileMoney * feePct) / 100).toFixed(2));

    return {
      kpis: {
        ...k,
        gross_revenue: Number(k.gross_revenue),
        mobile_money_revenue: mobileMoney,
        cash_revenue: Number(k.cash_revenue),
        platform_fee_pct: feePct,
        platform_commission: platformCommission,
        avg_rating: k.avg_rating !== null ? Number(k.avg_rating) : null,
      },
      dailySeries: seriesRows.map((s) => ({
        day: s.day,
        bookings: s.bookings,
        revenue: Number(s.revenue),
      })),
      operatorFinancials: operatorRows.map((o) => {
        const mm = Number(o.mobile_money_revenue);
        const comm = Number(((mm * feePct) / 100).toFixed(2));
        return {
          ...o,
          gross_revenue: Number(o.gross_revenue),
          mobile_money_revenue: mm,
          cash_revenue: Number(o.cash_revenue),
          platform_commission: comm,
          net_payout: Number((mm - comm).toFixed(2)),
          rating_avg: o.rating_avg !== null ? Number(o.rating_avg) : null,
        };
      }),
    };
  });
}

export async function listAdminDiscrepancies(userId: string) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);

    const [cases, staleGpsTrips, cancelledTripBookings, staleInquiries, refundedBookings] =
      await Promise.all([
        tx`
          SELECT d.*, o.name AS operator_name
          FROM public.discrepancies d
          LEFT JOIN public.operators o ON o.id = d.operator_id
          ORDER BY
            CASE d.status WHEN 'open' THEN 0 WHEN 'investigating' THEN 1 ELSE 2 END,
            d.created_at DESC
          LIMIT 100
        `,
        tx`
          SELECT t.id AS trip_id, t.origin, t.destination, t.depart_at, t.gps_updated_at, o.id AS operator_id, o.name AS operator_name
          FROM public.trips t
          JOIN public.operators o ON o.id = t.operator_id
          WHERE t.status = 'scheduled'
            AND t.live_status = 'departed'
            AND (t.gps_updated_at IS NULL OR t.gps_updated_at < now() - interval '5 minutes')
          LIMIT 25
        `,
        tx`
          SELECT b.id AS booking_id, b.ticket_code, b.passenger_name, b.phone, b.total, o.id AS operator_id, o.name AS operator_name, t.origin, t.destination
          FROM public.bus_bookings b
          JOIN public.trips t ON t.id = b.trip_id
          JOIN public.operators o ON o.id = t.operator_id
          WHERE t.status = 'cancelled' AND b.status = 'booked'
          LIMIT 25
        `,
        tx`
          SELECT id, name, contact, message, created_at
          FROM public.inquiries
          WHERE status = 'new' AND created_at < now() - interval '24 hours'
          LIMIT 25
        `,
        tx`
          SELECT b.id AS booking_id, b.ticket_code, b.passenger_name, b.total, o.id AS operator_id, o.name AS operator_name
          FROM public.bus_bookings b
          JOIN public.trips t ON t.id = b.trip_id
          JOIN public.operators o ON o.id = t.operator_id
          WHERE b.payment_status = 'refunded'
          ORDER BY b.created_at DESC
          LIMIT 20
        `,
      ]);

    return {
      cases,
      signals: {
        staleGpsTrips,
        cancelledTripBookings,
        staleInquiries,
        refundedBookings: refundedBookings.map((r) => ({ ...r, total: Number(r["total"]) })),
      },
    };
  });
}

export async function createDiscrepancy(
  userId: string,
  input: {
    kind: string;
    severity: string;
    title: string;
    description: string;
    operatorId?: string | null;
    tripId?: string | null;
    bookingId?: string | null;
  },
) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    const rows = await tx<{ id: string }[]>`
      INSERT INTO public.discrepancies (
        kind, severity, title, description, operator_id, trip_id, booking_id, created_by
      )
      VALUES (
        ${input.kind},
        ${input.severity},
        ${input.title},
        ${input.description},
        ${input.operatorId ?? null}::uuid,
        ${input.tripId ?? null}::uuid,
        ${input.bookingId ?? null}::uuid,
        ${userId}::uuid
      )
      RETURNING id
    `;
    return rows[0]!;
  });
}

export async function updateDiscrepancy(
  userId: string,
  id: string,
  patch: { status?: string; severity?: string; resolutionNotes?: string },
) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    const rows = await tx<{ id: string }[]>`
      UPDATE public.discrepancies
      SET
        status = COALESCE(${patch.status ?? null}, status),
        severity = COALESCE(${patch.severity ?? null}, severity),
        resolution_notes = COALESCE(${patch.resolutionNotes ?? null}, resolution_notes),
        updated_at = now()
      WHERE id = ${id}::uuid
      RETURNING id
    `;
    if (!rows[0]) throw new NotFoundError("Discrepancy case not found");
    return rows[0];
  });
}

export async function listPromos(userId: string) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    const rows = await tx<{ discount_value: string | number; [k: string]: unknown }[]>`
      SELECT * FROM public.promo_codes
      ORDER BY active DESC, created_at DESC
      LIMIT 100
    `;
    return rows.map((r) => ({ ...r, discount_value: Number(r.discount_value) }));
  });
}

export async function createPromo(
  userId: string,
  input: {
    code: string;
    description: string;
    discountType: "percent" | "fixed";
    discountValue: number;
    maxUses?: number | null;
    validUntil?: string | null;
  },
) {
  if (input.discountType === "percent" && input.discountValue > 100) {
    throw new BadRequestError("Percent discount cannot exceed 100%");
  }
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    const rows = await tx<{ id: string }[]>`
      INSERT INTO public.promo_codes (
        code, description, discount_type, discount_value, max_uses, valid_until, created_by
      )
      VALUES (
        ${input.code.toUpperCase()},
        ${input.description},
        ${input.discountType},
        ${input.discountValue},
        ${input.maxUses ?? null},
        ${input.validUntil ?? null}::timestamptz,
        ${userId}::uuid
      )
      RETURNING id
    `;
    return rows[0]!;
  });
}

export async function updatePromo(userId: string, id: string, active: boolean) {
  return withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
    const rows = await tx<{ id: string }[]>`
      UPDATE public.promo_codes SET active = ${active} WHERE id = ${id}::uuid RETURNING id
    `;
    if (!rows[0]) throw new NotFoundError("Promo code not found");
    return rows[0];
  });
}

export async function getAdminSystemStatus(userId: string) {
  await withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
  });

  const env = getEnv();
  const sql = getSql();
  const [dbOk, redisStatus, migrations] = await Promise.all([
    pingDb(),
    pingRedis(),
    sql<{ filename: string; applied_at: string }[]>`
      SELECT filename, applied_at FROM public.schema_migrations ORDER BY applied_at DESC LIMIT 15
    `.catch(() => []),
  ]);

  return {
    db: dbOk ? "connected" : "disconnected",
    redis: redisStatus,
    nodeEnv: env.NODE_ENV,
    cookieSecure: env.COOKIE_SECURE,
    platformFeePct: env.PLATFORM_FEE_PCT,
    corsOrigins: env.CORS_ORIGIN.split(",").map((s) => s.trim()),
    providers: getAuthProvidersStatus(),
    migrations,
  };
}

export async function runAdminMaintenance(
  userId: string,
  action: "sweep_holds" | "materialize_recurring",
) {
  await withDbContext({ role: "authenticated", userId }, async (tx) => {
    await assertAdmin(tx, userId);
  });

  if (action === "sweep_holds") {
    const affectedTrips = await sweepExpiredBookingHolds();
    return { action, affectedCount: affectedTrips.length };
  }

  let createdCount = 0;
  await withDbContext({ role: "service_role" }, async (tx) => {
    for (let offset = 0; offset < 30; offset++) {
      const r = await tx<{ created: number }[]>`
        SELECT public.ensure_recurring_trips_for_date(((now() AT TIME ZONE 'Africa/Lusaka')::date + ${offset}::int)) AS created
      `;
      createdCount += r[0]?.created ?? 0;
    }
  });
  if (createdCount > 0) await invalidateTripCaches();
  return { action, affectedCount: createdCount };
}
