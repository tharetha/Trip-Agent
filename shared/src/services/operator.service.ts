import { apiFetch } from "../lib/api-client";
import type { SeatMapConfig } from "../lib/bus";
import type { LiveRouteManifest } from "./verify.service";

export type OperatorStaffRole = "owner" | "dispatcher" | "driver" | "conductor";

export interface OperatorProfile {
  operator: {
    id: string;
    name: string;
    phone: string;
    approved: boolean;
    created_at: string;
    tpin?: string | null;
    frozen_reason?: string | null;
    logo_data_url?: string | null;
  } | null;
  role: OperatorStaffRole | null;
  hasConductors: boolean;
  isAdmin: boolean;
}

export interface OperatorDocMeta {
  id: string;
  doc_label: string;
  file_name: string;
  size_bytes: number;
  status: "pending" | "approved" | "rejected" | "expired";
  admin_notes?: string | null;
  expires_at?: string | null;
  created_at: string;
}

export interface ComplianceAlertPayload {
  notifications: {
    id: string;
    kind: string;
    title: string;
    body: string;
    meta: Record<string, unknown>;
    created_at: string;
  }[];
  expiringVehicles: {
    id: string;
    registration_no: string;
    insurance_expires_at: string | null;
    road_tax_expires_at: string | null;
    fitness_expires_at: string | null;
  }[];
}

export interface OperatorTrip {
  id: string;
  operator_id: string;
  schedule_template_id?: string | null;
  route_id?: string | null;
  vehicle_id?: string | null;
  fare_version_id?: string | null;
  service_mode?: "enroute_segmented" | "direct_express";
  current_stop_sequence?: number;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  price: number;
  seats_total: number;
  bus_name: string | null;
  bus_type: string;
  distance_km?: number | null;
  seat_layout: string;
  seat_config: SeatMapConfig;
  amenities: string[];
  driver_user_id: string | null;
  driver_name?: string | null;
  conductor_user_id: string | null;
  conductor_name?: string | null;
  origin_dispatcher_id?: string | null;
  origin_dispatcher_name?: string | null;
  destination_dispatcher_id?: string | null;
  destination_dispatcher_name?: string | null;
  halfway_handed_over_at?: string | null;
  vehicle_fleet_status?: string | null;
  active_started_at: string | null;
  active_ended_at: string | null;
  gps_latitude: number | null;
  gps_longitude: number | null;
  gps_updated_at: string | null;
  telemetry_heading: number | null;
  telemetry_speed_kmh: number | null;
  telemetry_altitude_m: number | null;
  status: string;
  live_status: string;
  fms_status?: "UNASSIGNED" | "ASSIGNED" | "AT_DEPARTURE_STATION" | "EN_ROUTE" | "ARRIVED" | "CANCELLED";
  station_arrived_at?: string | null;
  start_odometer_km?: number | null;
  end_odometer_km?: number | null;
  actual_distance_km?: number | null;
  odometer_variance_flagged?: boolean;
  odometer_variance_pct?: number | null;
  delay_minutes: number;
  created_at: string;
  trip_stops: {
    id: string;
    trip_id: string;
    kind: "pickup" | "dropoff";
    name: string;
    stop_time: string | null;
    stop_sequence?: number | null;
    allow_pickup?: boolean;
    allow_dropoff?: boolean;
    stop_status?: string;
    actual_arrival_at?: string | null;
    actual_departure_at?: string | null;
  }[];
  seat_blocks: {
    seat_no: number;
    seat_code: string;
    reason: string;
    note: string | null;
    pickup_stop_sequence?: number;
    dropoff_stop_sequence?: number | null;
  }[];
}

export interface OperatorBooking {
  id: string;
  trip_id: string;
  ticket_code: string;
  passenger_name: string;
  phone: string;
  seats: number;
  seat_numbers: number[];
  seat_codes: string[];
  total: number;
  payment_method: string;
  payment_ref: string | null;
  payment_status: string;
  hold_expires_at: string | null;
  status: string;
  booking_channel?: "online" | "dispatcher_booth";
  booked_by_user_id?: string | null;
  created_at: string;
  trips: {
    origin: string;
    destination: string;
    depart_at: string;
    operator_id: string;
  };
  pickup: { name: string } | null;
  dropoff: { name: string } | null;
}

export interface OperatorStaffMember {
  user_id: string;
  role: OperatorStaffRole;
  is_active: boolean;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  created_at: string;
  weekly_trips_count?: number;
  weekly_hours?: number;
  weekly_days?: number[];
  recurring_days_count?: number;
}

export interface ScheduleDayAssignment {
  id?: string;
  schedule_template_id: string;
  day_of_week: number;
  active: boolean;
  driver_user_id: string | null;
  driver_name?: string | null;
  conductor_user_id: string | null;
  conductor_name?: string | null;
  vehicle_id: string | null;
  bus_name: string | null;
  bus_type: string | null;
}

export interface ScheduleTemplate {
  id: string;
  origin: string;
  destination: string;
  depart_time_local: string;
  duration_minutes: number;
  price: number;
  seats_total: number;
  bus_type: string;
  bus_name: string | null;
  distance_km?: number | null;
  driver_user_id?: string | null;
  driver_name?: string | null;
  conductor_user_id?: string | null;
  conductor_name?: string | null;
  is_permanent?: boolean;
  active?: boolean;
  published?: boolean;
  service_mode?: "enroute_segmented" | "direct_express";
  days_of_week: number[];
  day_assignments?: ScheduleDayAssignment[];
}

export type FleetVehicleStatus =
  | "AVAILABLE"
  | "ASSIGNED"
  | "AT_DEPARTURE_STATION"
  | "EN_ROUTE"
  | "ARRIVED"
  | "IN_MAINTENANCE";

export interface FmsVehicle {
  id: string;
  operator_id: string;
  registration_no: string;
  fleet_name: string | null;
  make_model: string | null;
  year_of_manufacture: number | null;
  bus_type: string;
  seats_total: number;
  seat_layout: string;
  seat_config: SeatMapConfig;
  amenities: string[];
  fleet_status: FleetVehicleStatus;
  current_odometer_km: number;
  engine_hours: number;
  service_interval_km: number;
  last_service_odometer_km: number;
  current_terminal_code: string | null;
  insurance_issued_at?: string | null;
  insurance_expires_at: string | null;
  road_tax_issued_at?: string | null;
  road_tax_expires_at?: string | null;
  fitness_issued_at?: string | null;
  fitness_expires_at: string | null;
  vin_chassis: string | null;
  notes: string | null;
  active: boolean;
  active_trip?: {
    id: string;
    origin: string;
    destination: string;
    depart_at: string;
    eta_at: string;
    fms_status: string;
    delay_minutes: number;
    driver_name: string | null;
    conductor_name: string | null;
  } | null;
}

export interface FmsVehicleAvailability extends FmsVehicle {
  window_available: boolean;
  window_conflict_kind: "maintenance" | "schedule" | "trip" | null;
  window_conflict_reason: string | null;
}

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

export interface MaintenanceRecord {
  id: string;
  operator_id: string;
  vehicle_id: string;
  registration_no?: string;
  make_model?: string | null;
  trip_id: string | null;
  record_kind: "routine_service" | "breakdown" | "emergency_alert" | "inspection";
  issue_category: string;
  description: string | null;
  cost_zmw: number;
  odometer_km: number | null;
  started_at: string;
  resolved_at: string | null;
  status: "open" | "in_progress" | "resolved";
  reported_by_name?: string | null;
}

export interface WeeklyBusReportRow {
  vehicle_id: string;
  plate_number: string;
  make_model: string | null;
  seat_capacity: number;
  total_km: number;
  delta_vs_fleet_avg_km: number;
  trips_completed: number;
  driving_hours: number;
  station_hours: number;
  maintenance_downtime_hours: number;
  tickets_sold: number;
  capacity_offered: number;
  load_factor_pct: number;
  gross_revenue_zmw: number;
  maintenance_cost_zmw: number;
  net_unit_economics_zmw: number;
  otp_pct: number | null;
}

export interface FleetBus {
  bus_key: string;
  bus_name: string;
  bus_type: string;
  seats_total: number;
  seat_layout: string;
  amenities: string[];
  current_status: string;
  current_route: string | null;
  current_depart_at: string | null;
  completed_trips: number;
  scheduled_trips: number;
  active_trips: number;
  total_km: number;
  total_seats_sold: number;
  current_driver_name: string | null;
  current_conductor_name: string | null;
  gps_latitude: number | null;
  gps_longitude: number | null;
  gps_updated_at: string | null;
  telemetry_speed_kmh: number | null;
  recent_trips: {
    id: string;
    origin: string;
    destination: string;
    depart_at: string;
    eta_at: string;
    status: string;
    live_status: string;
    distance_km: number | null;
    seats_sold: number;
    driver_name: string | null;
    conductor_name: string | null;
  }[];
}

export interface ReconciliationLedger {
  summary: {
    platformFeePct: number;
    grossPaid: number;
    cashCollected: number;
    mobileMoneyConfirmed: number;
    onlineTotal?: number;
    onlineCount?: number;
    dispatcherTotal?: number;
    dispatcherCount?: number;
    pendingAmount: number;
    refundedAmount: number;
    platformCommission: number;
    netOperatorPayout: number;
    byMethod: Record<string, { count: number; total: number }>;
  };
  entries: {
    booking_id: string;
    ticket_code: string;
    passenger_name: string;
    origin: string;
    destination: string;
    depart_at: string;
    seats: number;
    total: number;
    payment_method: string;
    payment_ref: string | null;
    payment_status: string;
    payment_confirmation_source: string | null;
    payment_confirmed_at: string | null;
    status: string;
    booking_channel?: "online" | "dispatcher_booth";
    booked_by_name?: string | null;
  }[];
}

export interface BoothHistoryEntry {
  id: string;
  ticket_code: string;
  trip_id: string;
  passenger_name: string;
  phone: string;
  seats: number;
  seat_codes: string[];
  total: number;
  payment_method: string;
  payment_status: string;
  status: string;
  hold_expires_at: string | null;
  created_at: string;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  bus_name: string | null;
  live_status: string;
  is_past: boolean;
}

export interface BoothHistorySummary {
  count: number;
  cashCollected: number;
  digitalCollected: number;
  pendingCash: number;
  totalSales: number;
}

export interface BoothHistoryPayload {
  entries: BoothHistoryEntry[];
  todaySummary: BoothHistorySummary;
  allTimeSummary?: BoothHistorySummary;
}

export interface OperatorAlertMessage {
  id: string;
  trip_id: string;
  sender_role: string;
  message: string;
  message_kind: string;
  escalated_to_operator: boolean;
  created_at: string;
  origin: string;
  destination: string;
  depart_at: string;
  bus_name: string | null;
}

export interface OperatorAlertsPayload {
  unreadMessagesCount: number;
  recentMessages: OperatorAlertMessage[];
  breakdownTrips: {
    trip_id: string;
    origin: string;
    destination: string;
    depart_at: string;
    bus_name: string | null;
    vehicle_id: string;
    registration_no: string;
    fms_status: string;
  }[];
  openBreakdownsCount: number;
}

export interface PrintableIssuedTicket {
  id: string;
  seat_no: number;
  seat_code: string | null;
  ticket_code?: string | null;
  unit_price?: number | null;
  passenger_name: string;
  passenger_phone: string | null;
  verification_token: string;
  used_at: string | null;
  boarding_status: string | null;
  disembarked_at: string | null;
}

export interface BoothTicketReceipt {
  ticket_code: string;
  operator_name: string;
  operator_phone: string;
  operator_logo_url?: string | null;
  operator_approved?: boolean;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  delay_minutes: number;
  bus_name: string | null;
  bus_type: string;
  live_status: string;
  service_mode?: string | null;
  pickup: string | null;
  pickup_time: string | null;
  dropoff: string | null;
  dropoff_time?: string | null;
  total: number;
  payment_method: string;
  payment_status: string;
  passenger_tickets: PrintableIssuedTicket[];
}

export interface BookingLookupResult {
  id: string;
  ticket_code: string;
  trip_id: string;
  passenger_name: string;
  phone: string;
  seats: number;
  seat_codes: string[];
  passengers: { seatNo?: number; name?: string; phone?: string }[];
  total: number;
  payment_method: string;
  payment_status: string;
  status: string;
  origin: string;
  destination: string;
  depart_at: string;
  bus_name: string | null;
  bus_type: string;
  issued_qr_count: number;
}

export interface DispatchMessage {
  id: string;
  trip_id: string;
  sender_id: string;
  sender_role: string;
  message: string;
  message_kind?: string;
  target_audience?: "crew" | "operator" | "both";
  escalated_to_operator?: boolean;
  created_at: string;
}

export const operatorService = {
  getMe(): Promise<OperatorProfile> {
    return apiFetch<OperatorProfile>("/operator/me");
  },

  register(input: {
    name: string;
    phone: string;
    tpin?: string;
    logoDataUrl?: string;
    documents?: { docLabel: string; fileName: string; mimeType: "application/pdf"; fileBase64: string }[];
  }): Promise<{ id: string }> {
    return apiFetch<{ id: string }>("/operator/register", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async listDocuments(): Promise<OperatorDocMeta[]> {
    const data = await apiFetch<{ documents: OperatorDocMeta[] }>("/operator/documents");
    return data.documents;
  },

  uploadDocument(input: {
    docLabel: string;
    fileName: string;
    mimeType: "application/pdf";
    fileBase64: string;
    expiresAt?: string | null;
  }): Promise<{ id: string }> {
    return apiFetch<{ id: string }>("/operator/documents", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  replaceDocument(
    id: string,
    input: {
      docLabel?: string;
      fileName: string;
      mimeType: "application/pdf";
      fileBase64: string;
      expiresAt?: string | null;
    },
  ): Promise<{ id: string; status: "pending" }> {
    return apiFetch<{ id: string; status: "pending" }>(
      `/operator/documents/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    );
  },

  getComplianceAlerts(): Promise<ComplianceAlertPayload> {
    return apiFetch<ComplianceAlertPayload>("/operator/compliance/alerts");
  },

  deleteDocument(id: string): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>(`/operator/documents/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  updateLogo(logoDataUrl: string): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>("/operator/logo", {
      method: "PATCH",
      body: JSON.stringify({ logoDataUrl }),
    });
  },

  getDashboard(page = 0): Promise<{ trips: OperatorTrip[]; bookings: OperatorBooking[]; role: OperatorStaffRole | null }> {
    return apiFetch<{ trips: OperatorTrip[]; bookings: OperatorBooking[]; role: OperatorStaffRole | null }>(
      `/operator/dashboard?page=${page}&limit=50`,
    );
  },

  async getFleet(): Promise<FleetBus[]> {
    const data = await apiFetch<{ fleet: FleetBus[] }>("/operator/fleet");
    return data.fleet;
  },

  createTrip(input: {
    operatorId: string;
    routeId?: string | null;
    vehicleId?: string | null;
    fareVersionId?: string | null;
    serviceMode?: "enroute_segmented" | "direct_express";
    origin: string;
    destination: string;
    departAt?: string;
    etaAt?: string;
    departTimeLocal?: string;
    etaTimeLocal?: string;
    durationMinutes?: number;
    price: number;
    seatsTotal: number;
    busType: string;
    busName: string | null;
    distanceKm?: number | null;
    seatLayout?: string;
    seatConfig?: SeatMapConfig;
    amenities?: string[];
    driverUserId?: string | null;
    conductorUserId?: string | null;
    originDispatcherId?: string | null;
    destinationDispatcherId?: string | null;
    scheduleMode?: "once" | "permanent";
    daysOfWeek?: number[];
    horizonDays?: number;
    stops: {
      kind?: "pickup" | "dropoff";
      name: string;
      stopTime?: string | null;
      stopTimeLocal?: string | null;
      stopSequence?: number;
      allowPickup?: boolean;
      allowDropoff?: boolean;
    }[];
    segmentFares?: {
      fromStopSequence: number;
      toStopSequence: number;
      amountZmw: number;
    }[];
  }): Promise<{ id?: string; templateId?: string; routeId?: string; fareVersionId?: string; createdCount: number }> {
    return apiFetch("/operator/trips", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateTrip(
    id: string,
    patch: {
      live_status?: string;
      delay_minutes?: number;
      status?: string;
      driver_user_id?: string | null;
      conductor_user_id?: string | null;
      origin_dispatcher_id?: string | null;
      destination_dispatcher_id?: string | null;
      vehicle_id?: string | null;
      bus_name?: string | null;
      bus_type?: string | null;
      distance_km?: number | null;
    },
  ): Promise<{ id: string }> {
    return apiFetch<{ id: string }>(`/operator/trips/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  blockSeat(
    tripId: string,
    input: {
      seatNo: number;
      reason: "walk_in" | "agency" | "maintenance";
      note?: string;
      pickupStopSequence?: number;
      dropoffStopSequence?: number;
    },
  ): Promise<{ seatNo: number; seatCode: string }> {
    return apiFetch<{ seatNo: number; seatCode: string }>(
      `/operator/trips/${encodeURIComponent(tripId)}/blocks`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  },

  unblockSeat(tripId: string, seatNo: number): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>(
      `/operator/trips/${encodeURIComponent(tripId)}/blocks/${seatNo}`,
      { method: "DELETE" },
    );
  },

  updateBooking(
    id: string,
    patch: { status?: string; payment_status?: string },
  ): Promise<{ id: string }> {
    return apiFetch<{ id: string }>(`/operator/bookings/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  async listStaff(): Promise<OperatorStaffMember[]> {
    const data = await apiFetch<{ staff: OperatorStaffMember[] }>("/operator/staff");
    return data.staff;
  },

  addStaff(input: {
    fullName?: string;
    phone?: string;
    email?: string;
    identifier?: string;
    role: "dispatcher" | "driver" | "conductor";
  }): Promise<{
    userId: string;
    role: string;
    fullName: string | null;
    phone: string | null;
    email: string | null;
    createdNewUser: boolean;
    temporaryPassword: string | null;
    emailSent: boolean;
    firebasePhoneReady: boolean;
  }> {
    return apiFetch("/operator/staff", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateStaff(
    userId: string,
    patch: { role?: "dispatcher" | "driver" | "conductor"; isActive?: boolean },
  ): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>(`/operator/staff/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  getStaffAvailability(params: {
    dayOfWeek?: number;
    departTimeLocal?: string;
    durationMinutes?: number;
    departAt?: string;
    etaAt?: string;
    excludeTripId?: string;
    excludeTemplateId?: string;
  }): Promise<{
    conflicts: Record<string, { kind: "inactive" | "schedule" | "trip"; label: string }>;
  }> {
    const qs = new URLSearchParams();
    if (params.dayOfWeek) qs.set("dayOfWeek", String(params.dayOfWeek));
    if (params.departTimeLocal) qs.set("departTimeLocal", params.departTimeLocal);
    if (params.durationMinutes) qs.set("durationMinutes", String(params.durationMinutes));
    if (params.departAt) qs.set("departAt", params.departAt);
    if (params.etaAt) qs.set("etaAt", params.etaAt);
    if (params.excludeTripId) qs.set("excludeTripId", params.excludeTripId);
    if (params.excludeTemplateId) qs.set("excludeTemplateId", params.excludeTemplateId);
    return apiFetch(`/operator/staff/availability?${qs.toString()}`);
  },

  removeStaff(userId: string): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>(`/operator/staff/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
  },

  async listTemplates(): Promise<ScheduleTemplate[]> {
    const data = await apiFetch<{ templates: ScheduleTemplate[] }>("/operator/templates");
    return data.templates;
  },

  createTemplate(input: {
    origin: string;
    destination: string;
    departTimeLocal: string;
    durationMinutes: number;
    price: number;
    seatsTotal: number;
    busType: string;
    busName?: string | null;
    distanceKm?: number | null;
    driverUserId?: string | null;
    conductorUserId?: string | null;
    isPermanent?: boolean;
    seatLayout?: string;
    seatConfig?: SeatMapConfig;
    amenities?: string[];
    stops: { kind: "pickup" | "dropoff"; name: string; offsetMinutes: number }[];
    daysOfWeek: number[];
  }): Promise<{ id: string }> {
    return apiFetch<{ id: string }>("/operator/templates", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateTemplateDay(
    templateId: string,
    dayOfWeek: number,
    input: {
      active: boolean;
      driverUserId: string | null;
      conductorUserId: string | null;
      vehicleId?: string | null;
      busName?: string | null;
      busType?: string | null;
    },
  ): Promise<{ ok: true; updatedFutureTrips: number }> {
    return apiFetch<{ ok: true; updatedFutureTrips: number }>(
      `/operator/templates/${encodeURIComponent(templateId)}/days/${dayOfWeek}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    );
  },

  activateTemplate(
    templateId: string,
    published: boolean,
  ): Promise<{ ok: true; published: boolean; activatedTrips: number }> {
    return apiFetch<{ ok: true; published: boolean; activatedTrips: number }>(
      `/operator/templates/${encodeURIComponent(templateId)}/activate`,
      {
        method: "POST",
        body: JSON.stringify({ published }),
      },
    );
  },

  generateFromTemplate(
    templateId: string,
    input: { startDate: string; daysAhead: number },
  ): Promise<{ createdCount: number }> {
    return apiFetch<{ createdCount: number }>(
      `/operator/templates/${encodeURIComponent(templateId)}/generate`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  },

  getReconciliation(from?: string, to?: string): Promise<ReconciliationLedger> {
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<ReconciliationLedger>(`/operator/reconciliation${suffix}`);
  },

  async listDispatchMessages(tripId: string): Promise<DispatchMessage[]> {
    const data = await apiFetch<{ messages: DispatchMessage[] }>(
      `/operator/trips/${encodeURIComponent(tripId)}/messages`,
    );
    return data.messages;
  },

  sendDispatchMessage(
    tripId: string,
    message: string,
    options?: {
      messageKind?: "radio" | "emergency" | "breakdown" | "escalation";
      targetAudience?: "crew" | "operator" | "both";
    },
  ): Promise<{ id: string; created_at: string }> {
    return apiFetch<{ id: string; created_at: string }>(
      `/operator/trips/${encodeURIComponent(tripId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({
          message,
          ...(options?.messageKind ? { messageKind: options.messageKind } : {}),
          ...(options?.targetAudience ? { targetAudience: options.targetAudience } : {}),
        }),
      },
    );
  },

  getTripManifest(tripId: string, stopSequence?: number): Promise<LiveRouteManifest> {
    const qs = stopSequence ? `?stopSequence=${stopSequence}` : "";
    return apiFetch<LiveRouteManifest>(
      `/operator/trips/${encodeURIComponent(tripId)}/manifest${qs}`,
    );
  },

  advanceTripStop(
    tripId: string,
    stopSequence: number,
    event: "arrive" | "depart" | "skip",
  ): Promise<{ ok: boolean; overstayFlagged?: number }> {
    return apiFetch<{ ok: boolean; overstayFlagged?: number }>(
      `/operator/trips/${encodeURIComponent(tripId)}/stops/${stopSequence}/advance`,
      {
        method: "POST",
        body: JSON.stringify({ event }),
      },
    );
  },

  async listFmsVehicles(): Promise<FmsVehicle[]> {
    const data = await apiFetch<{ vehicles: FmsVehicle[] }>("/operator/fms/vehicles");
    return data.vehicles;
  },

  async listFmsVehiclesForWindow(params: {
    dayOfWeek: number;
    departTimeLocal: string;
    durationMinutes: number;
    excludeTemplateId?: string;
  }): Promise<FmsVehicleAvailability[]> {
    const qs = new URLSearchParams({
      dayOfWeek: String(params.dayOfWeek),
      departTimeLocal: params.departTimeLocal,
      durationMinutes: String(params.durationMinutes),
    });
    if (params.excludeTemplateId) qs.set("excludeTemplateId", params.excludeTemplateId);
    const data = await apiFetch<{ vehicles: FmsVehicleAvailability[] }>(
      `/operator/fms/vehicles/availability?${qs.toString()}`,
    );
    return data.vehicles;
  },

  saveFmsVehicle(
    input: {
      id?: string;
      plateNumber: string;
      makeModel: string;
      yearOfManufacture?: number | null;
      seatCapacity: number;
      seatLayoutCode: string;
      busType: string;
      initialOdometerKm: number;
      initialEngineHours?: number;
      serviceIntervalKm: number;
      currentTerminalCode?: string | null;
      insuranceIssuedAt?: string | null;
      insuranceExpiresAt?: string | null;
      roadTaxIssuedAt?: string | null;
      roadTaxExpiresAt?: string | null;
      fitnessIssuedAt?: string | null;
      fitnessExpiresAt?: string | null;
      vinChassis?: string | null;
      notes?: string | null;
    },
  ): Promise<{ id: string }> {
    return apiFetch<{ id: string }>("/operator/fms/vehicles", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  previewBulkVehicles(input: { fileName: string; base64Content: string }): Promise<{
    rows: BulkVehiclePreviewRow[];
    validCount: number;
    errorCount: number;
  }> {
    return apiFetch("/operator/fms/vehicles/bulk-preview", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  commitBulkVehicles(rows: BulkVehiclePreviewRow[]): Promise<{ insertedCount: number }> {
    return apiFetch("/operator/fms/vehicles/bulk-commit", {
      method: "POST",
      body: JSON.stringify({ rows }),
    });
  },

  overrideVehicleStatus(
    vehicleId: string,
    input: { toStatus: FleetVehicleStatus; reasonCode: string; notes?: string },
  ): Promise<{ ok: true }> {
    return apiFetch(`/operator/fms/vehicles/${encodeURIComponent(vehicleId)}/override`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  swapTripBus(
    tripId: string,
    input: { newVehicleId: string; reasonCode: string; notes?: string },
  ): Promise<{ ok: true; swappedToPlate: string }> {
    return apiFetch(`/operator/fms/trips/${encodeURIComponent(tripId)}/swap-bus`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async listMaintenanceRecords(vehicleId?: string): Promise<MaintenanceRecord[]> {
    const qs = vehicleId ? `?vehicleId=${encodeURIComponent(vehicleId)}` : "";
    const data = await apiFetch<{ records: MaintenanceRecord[] }>(`/operator/fms/maintenance${qs}`);
    return data.records;
  },

  createMaintenanceRecord(input: {
    vehicleId: string;
    tripId?: string | null;
    recordKind: "routine_service" | "breakdown" | "inspection";
    issueCategory: string;
    description?: string;
    costZmw: number;
    odometerKm?: number | null;
    lockVehicleToMaintenance: boolean;
  }): Promise<{ id: string }> {
    return apiFetch("/operator/fms/maintenance", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  resolveMaintenanceRecord(
    id: string,
    input: {
      costZmw?: number;
      releaseVehicle: boolean;
      decisionOutcome?: "minor_resolved" | "major_maintenance";
      notes?: string;
    },
  ): Promise<{ ok: true; decisionOutcome?: "minor_resolved" | "major_maintenance" }> {
    return apiFetch(`/operator/fms/maintenance/${encodeURIComponent(id)}/resolve`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  getAlerts(): Promise<OperatorAlertsPayload> {
    return apiFetch<OperatorAlertsPayload>("/operator/alerts");
  },

  acknowledgeMessage(id: string): Promise<{ ok: true }> {
    return apiFetch(`/operator/messages/${encodeURIComponent(id)}/acknowledge`, {
      method: "POST",
    });
  },

  acknowledgeAllMessages(): Promise<{ ok: true }> {
    return apiFetch("/operator/messages/acknowledge-all", {
      method: "POST",
    });
  },

  escalateMessage(id: string): Promise<{ ok: true }> {
    return apiFetch(`/operator/messages/${encodeURIComponent(id)}/escalate`, {
      method: "POST",
    });
  },

  async lookupBookingByCode(code: string): Promise<BookingLookupResult> {
    const data = await apiFetch<{ booking: BookingLookupResult }>(
      `/operator/bookings/lookup/${encodeURIComponent(code.trim().toUpperCase())}`,
    );
    return data.booking;
  },

  confirmCashBooking(bookingId: string): Promise<{
    ok: true;
    alreadyPaid: boolean;
    ticketCode: string;
    qrCount: number;
    receipt?: BoothTicketReceipt | null;
  }> {
    return apiFetch(`/operator/bookings/${encodeURIComponent(bookingId)}/confirm-cash`, {
      method: "POST",
    });
  },

  createBoothBooking(input: {
    tripId: string;
    passengerName: string;
    phone: string;
    seats: number[];
    passengers?: {
      seatNo: number;
      name: string;
      phone?: string;
      gender?: "male" | "female" | "other" | "prefer_not_to_say";
      ageRange?: "child_teen" | "adult" | "senior";
      hasInfant?: boolean;
      healthNotes?: string;
    }[];
    pickupStopId?: string | null;
    dropoffStopId?: string | null;
    pickupStopSequence?: number;
    dropoffStopSequence?: number;
    paymentMethod?: "cash" | "airtel" | "mtn" | "zamtel";
    paymentRef?: string;
    markPaid?: boolean;
  }): Promise<{
    ok: true;
    bookingId: string;
    ticketCode: string;
    paymentStatus: string;
    qrCount: number;
    receipt: BoothTicketReceipt | null;
  }> {
    return apiFetch("/operator/bookings/on-behalf", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  getBoothHistory(date?: string): Promise<BoothHistoryPayload> {
    const qs = date ? `?date=${encodeURIComponent(date)}` : "";
    return apiFetch<BoothHistoryPayload>(`/operator/bookings/booth-history${qs}`);
  },

  async getBookingReceipt(bookingId: string): Promise<BoothTicketReceipt> {
    const data = await apiFetch<{ receipt: BoothTicketReceipt }>(
      `/operator/bookings/${encodeURIComponent(bookingId)}/receipt`,
    );
    return data.receipt;
  },

  async getWeeklyFleetReport(startDate: string): Promise<{
    startDate: string;
    endDate: string;
    fleetAverageKm: number;
    rows: WeeklyBusReportRow[];
  }> {
    return apiFetch(`/operator/fms/reports/weekly?startDate=${encodeURIComponent(startDate)}`);
  },
};
