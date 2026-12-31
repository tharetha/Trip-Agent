import { apiFetch, getActiveSession } from "../lib/api-client";

export interface AdminMe {
  email: string;
  profile: { full_name: string | null; job_title: string | null } | null;
  isAdmin: boolean;
}

export interface AdminOperatorDocument {
  id: string;
  doc_label: string;
  file_name: string;
  size_bytes: number;
  status: "pending" | "approved" | "rejected" | "expired";
  admin_notes?: string | null;
  expires_at?: string | null;
  created_at: string;
}

export interface AdminOperator {
  id: string;
  name: string;
  phone: string;
  approved: boolean;
  frozen_reason?: string | null;
  created_at: string;
  tpin?: string | null;
  logo_data_url?: string | null;
  trip_count?: number;
  staff_count?: number;
  rating_avg?: number | null;
  documents?: AdminOperatorDocument[];
}

export interface AdminOverview {
  kpis: {
    total_operators: number;
    pending_operators: number;
    total_users: number;
    active_trips: number;
    upcoming_trips: number;
    paid_bookings: number;
    pending_bookings: number;
    gross_revenue: number;
    mobile_money_revenue: number;
    cash_revenue: number;
    platform_fee_pct: number;
    platform_commission: number;
    avg_rating: number | null;
    open_discrepancies: number;
    open_inquiries: number;
    active_promos: number;
  };
  dailySeries: { day: string; bookings: number; revenue: number }[];
  operatorFinancials: {
    id: string;
    name: string;
    approved: boolean;
    trips_count: number;
    seats_sold: number;
    gross_revenue: number;
    mobile_money_revenue: number;
    cash_revenue: number;
    platform_commission: number;
    net_payout: number;
    rating_avg: number | null;
  }[];
}

export interface AdminDiscrepancyCase {
  id: string;
  kind: "user" | "operator" | "payment" | "telemetry" | "system";
  severity: "low" | "medium" | "high";
  title: string;
  description: string;
  operator_id: string | null;
  operator_name: string | null;
  trip_id: string | null;
  booking_id: string | null;
  status: "open" | "investigating" | "resolved";
  resolution_notes: string | null;
  created_at: string;
}

export interface AdminDiscrepanciesResponse {
  cases: AdminDiscrepancyCase[];
  signals: {
    staleGpsTrips: {
      trip_id: string;
      origin: string;
      destination: string;
      depart_at: string;
      gps_updated_at: string | null;
      operator_id: string;
      operator_name: string;
    }[];
    cancelledTripBookings: {
      booking_id: string;
      ticket_code: string;
      passenger_name: string;
      phone: string;
      total: number;
      operator_id: string;
      operator_name: string;
      origin: string;
      destination: string;
    }[];
    staleInquiries: {
      id: string;
      name: string;
      contact: string;
      message: string;
      created_at: string;
    }[];
    refundedBookings: {
      booking_id: string;
      ticket_code: string;
      passenger_name: string;
      total: number;
      operator_id: string;
      operator_name: string;
    }[];
  };
}

export interface AdminPromoCode {
  id: string;
  code: string;
  description: string;
  discount_type: "percent" | "fixed";
  discount_value: number;
  max_uses: number | null;
  used_count: number;
  valid_until: string | null;
  active: boolean;
  created_at: string;
}

export interface AdminSystemStatus {
  db: string;
  redis: string;
  nodeEnv: string;
  cookieSecure: boolean;
  platformFeePct: number;
  corsOrigins: string[];
  providers: { firebasePhone: boolean; brevoEmail: boolean; password: boolean };
  migrations: { filename: string; applied_at: string }[];
}

export interface AdminBooking {
  id: string;
  created_at: string;
  kind: string;
  origin: string;
  destination: string;
  depart_date: string | null;
  return_date: string | null;
  traveler_name: string;
  phone: string;
  status: string;
  staff_notes: string | null;
}

export interface AdminInquiry {
  id: string;
  created_at: string;
  name: string;
  contact: string;
  message: string;
  status: string;
  staff_notes: string | null;
}

export const adminService = {
  getMe(): Promise<AdminMe> {
    return apiFetch<AdminMe>("/admin/me");
  },

  async listOperators(page = 0): Promise<AdminOperator[]> {
    const data = await apiFetch<{ operators: AdminOperator[] }>(
      `/admin/operators?page=${page}&limit=50`,
    );
    return data.operators;
  },

  setOperatorApproved(id: string, approved: boolean): Promise<{ id: string }> {
    return apiFetch<{ id: string }>(`/admin/operators/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ approved }),
    });
  },

  async listBookings(page = 0): Promise<AdminBooking[]> {
    const data = await apiFetch<{ bookings: AdminBooking[] }>(
      `/admin/bookings?page=${page}&limit=50`,
    );
    return data.bookings;
  },

  updateBooking(id: string, patch: { status?: string; staff_notes?: string }): Promise<{ id: string }> {
    return apiFetch<{ id: string }>(`/admin/bookings/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  async listInquiries(page = 0): Promise<AdminInquiry[]> {
    const data = await apiFetch<{ inquiries: AdminInquiry[] }>(
      `/admin/inquiries?page=${page}&limit=50`,
    );
    return data.inquiries;
  },

  updateInquiry(id: string, patch: { status?: string; staff_notes?: string }): Promise<{ id: string }> {
    return apiFetch<{ id: string }>(`/admin/inquiries/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  getOverview(): Promise<AdminOverview> {
    return apiFetch<AdminOverview>("/admin/overview");
  },

  getDiscrepancies(): Promise<AdminDiscrepanciesResponse> {
    return apiFetch<AdminDiscrepanciesResponse>("/admin/discrepancies");
  },

  createDiscrepancy(input: {
    kind: "user" | "operator" | "payment" | "telemetry" | "system";
    severity: "low" | "medium" | "high";
    title: string;
    description: string;
    operatorId?: string | null;
    tripId?: string | null;
    bookingId?: string | null;
  }): Promise<{ id: string }> {
    return apiFetch<{ id: string }>("/admin/discrepancies", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateDiscrepancy(
    id: string,
    patch: {
      status?: "open" | "investigating" | "resolved";
      severity?: "low" | "medium" | "high";
      resolutionNotes?: string;
    },
  ): Promise<{ id: string }> {
    return apiFetch<{ id: string }>(`/admin/discrepancies/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  async listPromos(): Promise<AdminPromoCode[]> {
    const data = await apiFetch<{ promos: AdminPromoCode[] }>("/admin/promos");
    return data.promos;
  },

  createPromo(input: {
    code: string;
    description: string;
    discountType: "percent" | "fixed";
    discountValue: number;
    maxUses?: number | null;
    validUntil?: string | null;
  }): Promise<{ id: string }> {
    return apiFetch<{ id: string }>("/admin/promos", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updatePromo(id: string, active: boolean): Promise<{ id: string }> {
    return apiFetch<{ id: string }>(`/admin/promos/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ active }),
    });
  },

  getSystemStatus(): Promise<AdminSystemStatus> {
    return apiFetch<AdminSystemStatus>("/admin/system");
  },

  async fetchOperatorDocumentBlob(operatorId: string, docId: string): Promise<Blob> {
    const token = getActiveSession()?.accessToken;
    const base =
      (import.meta.env["VITE_API_BASE_URL"] as string | undefined)?.replace(/\/+$/, "") || "/api/v1";
    const res = await fetch(
      `${base}/admin/operators/${encodeURIComponent(operatorId)}/documents/${encodeURIComponent(docId)}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: "include",
      },
    );
    if (!res.ok) throw new Error("Could not load PDF document");
    return res.blob();
  },

  reviewOperatorDocument(
    operatorId: string,
    docId: string,
    patch: { status: "pending" | "approved" | "rejected"; adminNotes?: string; expiresAt?: string | null },
  ): Promise<{ id: string; status: string }> {
    return apiFetch(
      `/admin/operators/${encodeURIComponent(operatorId)}/documents/${encodeURIComponent(docId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  runMaintenance(
    action: "sweep_holds" | "materialize_recurring",
  ): Promise<{ action: string; affectedCount: number }> {
    return apiFetch<{ action: string; affectedCount: number }>("/admin/system/maintenance", {
      method: "POST",
      body: JSON.stringify({ action }),
    });
  },
};
