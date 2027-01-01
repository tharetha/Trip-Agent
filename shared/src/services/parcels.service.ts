import { apiFetch } from "../lib/api-client";

export type ParcelStatus =
  | "created"
  | "loaded"
  | "in_transit"
  | "arrived"
  | "ready_for_pickup"
  | "picked_up"
  | "exception"
  | "resolved";

export type ParcelPaymentModel = "sender_pays" | "receiver_pays";
export type ParcelPaymentStatus = "unpaid" | "collected" | "waived";

export interface ParcelRecord {
  id: string;
  tracking_code: string;
  operator_id: string;
  operator_name?: string;
  operator_phone?: string;
  sender_name: string;
  sender_phone: string;
  sender_email: string | null;
  receiver_name: string;
  receiver_phone: string;
  receiver_email: string | null;
  origin_terminal: string;
  destination_terminal: string;
  weight_kg: number;
  dimensions: string | null;
  description: string | null;
  fee_amount: number;
  payment_model: ParcelPaymentModel;
  cod_amount: number | null;
  payment_status: ParcelPaymentStatus;
  paid_at: string | null;
  paid_by: string | null;
  payment_method: string | null;
  status: ParcelStatus;
  notes: string | null;
  pickup_otp_sent_at?: string | null;
  created_at: string;
  updated_at?: string;
  trip_id?: string | null;
  trip_origin?: string | null;
  trip_destination?: string | null;
  depart_at?: string | null;
  eta_at?: string | null;
  delay_minutes?: number | null;
  bus_name?: string | null;
  bus_type?: string | null;
  trip_live_status?: string | null;
  trip_fms_status?: string | null;
  gps_latitude?: number | null;
  gps_longitude?: number | null;
  gps_updated_at?: string | null;
  telemetry_heading?: number | null;
  telemetry_speed_kmh?: number | null;
  telemetry_altitude_m?: number | null;
  active_started_at?: string | null;
  open_exceptions?: number;
}

export interface ParcelTimelineEvent {
  id: string;
  event_type: string;
  location_lat: number | null;
  location_lng: number | null;
  terminal_name: string | null;
  description: string;
  actor_role: string;
  created_at: string;
}

export interface ParcelException {
  id: string;
  exception_type: string;
  description: string;
  status: "open" | "in_progress" | "resolved";
  resolution_notes: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface ParcelDetail {
  parcel: ParcelRecord;
  timeline: ParcelTimelineEvent[];
  exceptions: ParcelException[];
}

export interface ParcelFinanceSummary {
  totalParcels: number;
  totalRevenue: number;
  senderPaidCollected: number;
  codCollected: number;
  codPending: number;
  openExceptions: number;
}

export interface OfflineOtpVerifier {
  trackingCode: string;
  salt: string;
  verifierHash: string;
  expiresAt: string;
}

export interface UserNotificationItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  meta: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

export interface CreatedParcelInvoice {
  id: string;
  trackingCode: string;
  qrUrl: string;
  operatorName: string;
  operatorPhone: string;
  operatorLogoUrl?: string | null;
  operatorApproved?: boolean;
  status: string;
  paymentStatus: string;
  codAmount: number | null;
  feeAmount: number;
  paymentModel: ParcelPaymentModel;
  senderName: string;
  senderPhone?: string;
  senderEmail?: string | null;
  receiverName: string;
  receiverPhone: string;
  receiverEmail: string | null;
  originTerminal: string;
  destinationTerminal: string;
  weightKg: number;
  dimensions?: string | null;
  description?: string | null;
  notes?: string | null;
  trip: {
    id: string;
    origin: string;
    destination: string;
    depart_at: string;
    eta_at?: string;
    bus_name: string | null;
    bus_type: string;
  };
  createdAt: string;
}

export function parcelRecordToInvoice(p: ParcelRecord): CreatedParcelInvoice {
  return {
    id: p.id,
    trackingCode: p.tracking_code,
    qrUrl: `/track-parcel?code=${p.tracking_code}`,
    operatorName: p.operator_name || "Trip Agent Operator",
    operatorPhone: p.operator_phone || "",
    status: p.status,
    paymentStatus: p.payment_status,
    codAmount: p.cod_amount,
    feeAmount: p.fee_amount,
    paymentModel: p.payment_model,
    senderName: p.sender_name,
    senderPhone: p.sender_phone,
    senderEmail: p.sender_email,
    receiverName: p.receiver_name,
    receiverPhone: p.receiver_phone,
    receiverEmail: p.receiver_email,
    originTerminal: p.origin_terminal,
    destinationTerminal: p.destination_terminal,
    weightKg: p.weight_kg,
    dimensions: p.dimensions,
    description: p.description,
    notes: p.notes,
    trip: {
      id: p.trip_id || "",
      origin: p.trip_origin || p.origin_terminal,
      destination: p.trip_destination || p.destination_terminal,
      depart_at: p.depart_at || p.created_at,
      eta_at: p.eta_at || undefined,
      bus_name: p.bus_name || null,
      bus_type: p.bus_type || "Coach",
    },
    createdAt: p.created_at,
  };
}

export const parcelsService = {
  create(input: {
    tripId: string;
    senderName: string;
    senderPhone: string;
    senderEmail?: string;
    receiverName: string;
    receiverPhone: string;
    receiverEmail?: string;
    originTerminal: string;
    destinationTerminal: string;
    originStopSequence?: number;
    destinationStopSequence?: number;
    weightKg: number;
    dimensions?: string;
    description?: string;
    feeAmount: number;
    paymentModel: ParcelPaymentModel;
    codAmount?: number | null;
    paymentMethod?: "cash" | "mobile_money" | "card";
    notes?: string;
  }): Promise<CreatedParcelInvoice> {
    return apiFetch<CreatedParcelInvoice>("/parcels", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async listStaff(filters?: { status?: string; terminal?: string; from?: string; to?: string }): Promise<ParcelRecord[]> {
    const qs = new URLSearchParams();
    if (filters?.status) qs.set("status", filters.status);
    if (filters?.terminal) qs.set("terminal", filters.terminal);
    if (filters?.from) qs.set("from", filters.from);
    if (filters?.to) qs.set("to", filters.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const data = await apiFetch<{ parcels: ParcelRecord[] }>(`/parcels${suffix}`);
    return data.parcels;
  },

  getStaffByCode(code: string): Promise<ParcelDetail> {
    return apiFetch<ParcelDetail>(`/parcels/${encodeURIComponent(code.trim().toUpperCase())}`);
  },

  update(
    code: string,
    input: {
      tripId?: string;
      senderName?: string;
      senderPhone?: string;
      senderEmail?: string;
      receiverName?: string;
      receiverPhone?: string;
      receiverEmail?: string;
      originTerminal?: string;
      destinationTerminal?: string;
      originStopSequence?: number;
      destinationStopSequence?: number;
      weightKg?: number;
      dimensions?: string;
      description?: string;
      feeAmount?: number;
      paymentModel?: ParcelPaymentModel;
      codAmount?: number | null;
      paymentMethod?: "cash" | "mobile_money" | "card";
      notes?: string;
    },
  ): Promise<ParcelDetail> {
    return apiFetch<ParcelDetail>(`/parcels/${encodeURIComponent(code.trim().toUpperCase())}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  scanLoad(code: string, tripId?: string): Promise<{ ok: true; trackingCode: string; status: string }> {
    return apiFetch(`/parcels/${encodeURIComponent(code.trim().toUpperCase())}/load`, {
      method: "POST",
      body: JSON.stringify(tripId ? { tripId } : {}),
    });
  },

  confirmArrival(code: string): Promise<{
    ok: true;
    trackingCode: string;
    status: string;
    otpSentToEmail: boolean;
    offlineVerifier?: OfflineOtpVerifier;
  }> {
    return apiFetch(`/parcels/${encodeURIComponent(code.trim().toUpperCase())}/confirm-arrival`, {
      method: "POST",
    });
  },

  completePickup(
    code: string,
    input: { pickupOtp: string; paymentMethod?: "cash" | "mobile_money" | "card" },
  ): Promise<{ ok: true; trackingCode: string; status: string }> {
    return apiFetch(`/parcels/${encodeURIComponent(code.trim().toUpperCase())}/pickup`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  createException(
    code: string,
    input: { exceptionType: string; description: string },
  ): Promise<{ id: string; ok: true }> {
    return apiFetch(`/parcels/${encodeURIComponent(code.trim().toUpperCase())}/exception`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  resolveException(
    exceptionId: string,
    input: { status: "in_progress" | "resolved"; resolutionNotes: string },
  ): Promise<{ ok: true }> {
    return apiFetch(`/parcels/exceptions/${encodeURIComponent(exceptionId)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  getFinance(): Promise<ParcelFinanceSummary> {
    return apiFetch<ParcelFinanceSummary>("/parcels/finance/summary");
  },

  async getMine(): Promise<ParcelDetail[]> {
    const data = await apiFetch<{ parcels: ParcelDetail[] }>("/parcels/mine");
    return data.parcels;
  },

  async getNotifications(): Promise<UserNotificationItem[]> {
    const data = await apiFetch<{ notifications: UserNotificationItem[] }>("/parcels/notifications");
    return data.notifications;
  },

  markNotificationRead(id: string): Promise<{ ok: true }> {
    return apiFetch(`/parcels/notifications/${encodeURIComponent(id)}/read`, { method: "POST" });
  },

  markAllNotificationsRead(): Promise<{ ok: true }> {
    return apiFetch("/parcels/notifications/read-all", { method: "POST" });
  },

  requestPublicOtp(input: {
    trackingCode: string;
    channel?: "sms" | "email";
    phone?: string;
    email?: string;
  }): Promise<{ otpSent: true; channel: "sms" | "email"; devOtp?: string }> {
    return apiFetch("/parcels/public/otp-request", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  verifyPublicOtp(input: {
    trackingCode: string;
    otp: string;
    phone?: string;
    email?: string;
  }): Promise<{ sessionToken: string; trackingCode: string }> {
    return apiFetch("/parcels/public/otp-verify", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  getPublicTracking(code: string, sessionToken: string): Promise<ParcelDetail> {
    return apiFetch<ParcelDetail>(`/parcels/public/${encodeURIComponent(code.trim().toUpperCase())}`, {
      headers: { "X-Parcel-Token": sessionToken },
    });
  },

  reportPublicIssue(
    code: string,
    sessionToken: string,
    input: { exceptionType: string; description: string },
  ): Promise<{ ticketId: string; ok: true }> {
    return apiFetch(`/parcels/public/${encodeURIComponent(code.trim().toUpperCase())}/issue`, {
      method: "POST",
      headers: { "X-Parcel-Token": sessionToken },
      body: JSON.stringify(input),
    });
  },
};
