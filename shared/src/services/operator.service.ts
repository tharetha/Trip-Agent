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
  } | null;
  role: OperatorStaffRole | null;
  hasConductors: boolean;
  isAdmin: boolean;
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
  full_name: string | null;
  email: string | null;
  phone: string | null;
  created_at: string;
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
  days_of_week: number[];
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
  }[];
}

export interface DispatchMessage {
  id: string;
  trip_id: string;
  sender_id: string;
  sender_role: string;
  message: string;
  created_at: string;
}

export const operatorService = {
  getMe(): Promise<OperatorProfile> {
    return apiFetch<OperatorProfile>("/operator/me");
  },

  register(input: { name: string; phone: string }): Promise<{ id: string }> {
    return apiFetch<{ id: string }>("/operator/register", {
      method: "POST",
      body: JSON.stringify(input),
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
    driverUserId: string;
    conductorUserId?: string | null;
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
  }): Promise<{ id: string; templateId?: string; routeId?: string; fareVersionId?: string; createdCount: number }> {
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
    driverUserId: string;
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

  sendDispatchMessage(tripId: string, message: string): Promise<{ id: string; created_at: string }> {
    return apiFetch<{ id: string; created_at: string }>(
      `/operator/trips/${encodeURIComponent(tripId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ message }),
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
};
