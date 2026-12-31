import { apiFetch, getActiveSession } from "../lib/api-client";
import {
  getOfflineMyTrips,
  getOfflineTicket,
  saveOfflineMyTrips,
  saveOfflineTicket,
} from "../lib/offline-store";

export type PassengerGender = "male" | "female" | "other" | "prefer_not_to_say";
export type PassengerAgeRange = "child_teen" | "adult" | "senior";

export interface PassengerDetailInput {
  seatNo: number;
  name: string;
  phone?: string;
  gender?: PassengerGender;
  ageRange?: PassengerAgeRange;
  hasInfant?: boolean;
  healthNotes?: string;
}

export interface BookingLegInput {
  tripId: string;
  passengerName: string;
  phone: string;
  seats: number[];
  passengers?: PassengerDetailInput[];
  pickupStopId: string | null;
  dropoffStopId: string | null;
  pickupStopSequence?: number | null;
  dropoffStopSequence?: number | null;
  paymentMethod: string;
  paymentRef: string;
}

export interface MyTripBooking {
  id: string;
  ticket_code: string;
  passenger_name: string;
  seat_numbers: number[];
  seat_codes: string[];
  seats: number;
  payment_status: string;
  status: string;
  total: number;
  service_mode?: string | null;
  pickup_stop_sequence?: number | null;
  dropoff_stop_sequence?: number | null;
  hold_expires_at: string | null;
  booking_group_id: string | null;
  my_rating: number | null;
  trips: {
    id: string;
    origin: string;
    destination: string;
    depart_at: string;
    eta_at: string;
    live_status: string;
    delay_minutes: number;
    status: string;
    operators: { name: string } | null;
  };
  pickup: { name: string; stop_time: string | null } | null;
  dropoff: { name: string } | null;
}

export interface TicketDetails {
  ticket_code: string;
  passenger_name: string;
  seats: number;
  seat_numbers: number[];
  seat_codes: string[];
  total: number;
  payment_method: string;
  payment_status: string;
  status: string;
  hold_expires_at: string | null;
  operator_name: string;
  operator_phone: string;
  origin: string;
  destination: string;
  depart_at: string;
  eta_at: string;
  bus_name: string | null;
  bus_type: string;
  live_status: string;
  delay_minutes: number;
  pickup: string | null;
  pickup_time: string | null;
  dropoff: string | null;
  dropoff_time?: string | null;
  service_mode?: string | null;
  pickup_stop_sequence?: number | null;
  dropoff_stop_sequence?: number | null;
  booking: {
    id: string;
    trip_id: string;
    seat_codes: string[];
    hold_expires_at: string | null;
    passenger_tickets: {
      id: string;
      booking_id: string;
      trip_id: string;
      seat_no: number;
      seat_code: string | null;
      ticket_code?: string | null;
      unit_price?: number | null;
      passenger_name: string;
      passenger_phone: string | null;
      verification_token: string;
      issued_at: string;
      used_at: string | null;
      used_by: string | null;
      pickup_stop_sequence?: number | null;
      dropoff_stop_sequence?: number | null;
      boarding_status?: string | null;
      boarded_at?: string | null;
      disembarked_at?: string | null;
    }[];
    trips: {
      gps_latitude: number | null;
      gps_longitude: number | null;
      gps_updated_at: string | null;
      telemetry_heading: number | null;
      telemetry_speed_kmh: number | null;
      telemetry_altitude_m: number | null;
      active_started_at: string | null;
      live_status: string;
      eta_at: string;
      delay_minutes: number;
      status: string;
    } | null;
  } | null;
  updates: {
    id: string;
    kind: string;
    message: string;
    created_at: string;
  }[];
}

export const bookingsService = {
  async bookSeats(input: BookingLegInput): Promise<string> {
    const data = await apiFetch<{ ticketCode: string }>("/bookings", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.ticketCode;
  },

  async bookItinerary(input: {
    outbound: BookingLegInput;
    returnTrip?: BookingLegInput;
  }): Promise<{ ticketCode: string; returnTicketCode?: string; bookingGroupId?: string }> {
    return apiFetch<{ ticketCode: string; returnTicketCode?: string; bookingGroupId?: string }>(
      "/bookings",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  },

  async getMyTrips(page: number): Promise<MyTripBooking[]> {
    const userId = getActiveSession()?.user.id;
    try {
      const data = await apiFetch<{ bookings: MyTripBooking[] }>(`/bookings/my-trips?page=${page}`);
      if (userId && page === 0) {
        await saveOfflineMyTrips(userId, data.bookings);
      }
      return data.bookings;
    } catch (err) {
      if (userId && page === 0 && !(err instanceof Error && "status" in err)) {
        const cached = await getOfflineMyTrips<MyTripBooking>(userId);
        if (cached) return cached;
      }
      throw err;
    }
  },

  async getTicket(code: string): Promise<TicketDetails | null> {
    const userId = getActiveSession()?.user.id;
    try {
      const data = await apiFetch<{ ticket: TicketDetails | null }>(
        `/tickets/${encodeURIComponent(code)}`,
      );
      if (userId && data.ticket) {
        await saveOfflineTicket(userId, code, data.ticket);
      }
      return data.ticket;
    } catch (err) {
      if (userId && !(err instanceof Error && "status" in err)) {
        const cached = await getOfflineTicket<TicketDetails>(userId, code);
        if (cached) return cached;
      }
      throw err;
    }
  },

  rateBooking(bookingId: string, input: { rating: number; comment: string }): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>(`/bookings/${encodeURIComponent(bookingId)}/rate`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  cancelBooking(bookingId: string): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>(`/bookings/${encodeURIComponent(bookingId)}/cancel`, {
      method: "POST",
    });
  },
};
