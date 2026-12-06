export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      booking_activity: {
        Row: {
          booking_id: string
          created_at: string
          id: string
          kind: string
          message: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          id?: string
          kind: string
          message: string
        }
        Update: {
          booking_id?: string
          created_at?: string
          id?: string
          kind?: string
          message?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_activity_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bus_bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_seats: {
        Row: {
          booking_id: string
          seat_no: number
          trip_id: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          seat_no: number
          trip_id: string
        }
        Update: {
          booking_id?: string
          seat_no?: number
          trip_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_seats_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bus_bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_seats_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          created_at: string
          depart_date: string | null
          destination: string
          id: string
          kind: string
          origin: string
          phone: string
          return_date: string | null
          staff_notes: string | null
          status: string
          traveler_name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          depart_date?: string | null
          destination: string
          id?: string
          kind: string
          origin: string
          phone: string
          return_date?: string | null
          staff_notes?: string | null
          status?: string
          traveler_name: string
        }
        Update: {
          created_at?: string
          depart_date?: string | null
          destination?: string
          id?: string
          kind?: string
          origin?: string
          phone?: string
          return_date?: string | null
          staff_notes?: string | null
          status?: string
          traveler_name?: string
        }
        Relationships: []
      }
      bus_bookings: {
        Row: {
          created_at: string
          dropoff_stop_id: string | null
          id: string
          passenger_name: string
          payment_confirmation_source: string | null
          payment_confirmed_at: string | null
          payment_confirmed_by: string | null
          payment_method: string
          payment_ref: string | null
          payment_status: string
          phone: string
          pickup_stop_id: string | null
          seat_numbers: number[]
          seats: number
          status: string
          ticket_code: string
          total: number
          trip_id: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dropoff_stop_id?: string | null
          id?: string
          passenger_name: string
          payment_confirmation_source?: string | null
          payment_confirmed_at?: string | null
          payment_confirmed_by?: string | null
          payment_method: string
          payment_ref?: string | null
          payment_status?: string
          phone: string
          pickup_stop_id?: string | null
          seat_numbers?: number[]
          seats: number
          status?: string
          ticket_code: string
          total: number
          trip_id: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          dropoff_stop_id?: string | null
          id?: string
          passenger_name?: string
          payment_confirmation_source?: string | null
          payment_confirmed_at?: string | null
          payment_confirmed_by?: string | null
          payment_method?: string
          payment_ref?: string | null
          payment_status?: string
          phone?: string
          pickup_stop_id?: string | null
          seat_numbers?: number[]
          seats?: number
          status?: string
          ticket_code?: string
          total?: number
          trip_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bus_bookings_dropoff_stop_id_fkey"
            columns: ["dropoff_stop_id"]
            isOneToOne: false
            referencedRelation: "trip_stops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bus_bookings_pickup_stop_id_fkey"
            columns: ["pickup_stop_id"]
            isOneToOne: false
            referencedRelation: "trip_stops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bus_bookings_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      inquiries: {
        Row: {
          contact: string
          created_at: string
          id: string
          message: string
          name: string
          staff_notes: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          contact: string
          created_at?: string
          id?: string
          message: string
          name: string
          staff_notes?: string | null
          status?: string
        }
        Update: {
          contact?: string
          created_at?: string
          id?: string
          message?: string
          name?: string
          staff_notes?: string | null
          status?: string
        }
        Relationships: []
      }
      operator_members: {
        Row: {
          operator_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          operator_id: string
          user_id: string
        }
        Update: {
          operator_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "operator_members_operator_id_fkey"
            columns: ["operator_id"]
            isOneToOne: false
            referencedRelation: "operators"
            referencedColumns: ["id"]
          },
        ]
      }
      operators: {
        Row: {
          approved: boolean
          created_at: string
          id: string
          name: string
          phone: string
        }
        ComputedFields: never
        Insert: {
          approved?: boolean
          created_at?: string
          id?: string
          name: string
          phone: string
        }
        Update: {
          approved?: boolean
          created_at?: string
          id?: string
          name?: string
          phone?: string
        }
        Relationships: []
      }
      passenger_tickets: {
        Row: {
          booking_id: string
          id: string
          issued_at: string
          passenger_name: string
          seat_no: number
          trip_id: string
          used_at: string | null
          used_by: string | null
          verification_token: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          id?: string
          issued_at?: string
          passenger_name: string
          seat_no: number
          trip_id: string
          used_at?: string | null
          used_by?: string | null
          verification_token?: string
        }
        Update: {
          booking_id?: string
          id?: string
          issued_at?: string
          passenger_name?: string
          seat_no?: number
          trip_id?: string
          used_at?: string | null
          used_by?: string | null
          verification_token?: string
        }
        Relationships: [
          {
            foreignKeyName: "passenger_tickets_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bus_bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "passenger_tickets_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string | null
          id: string
          job_title: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          full_name?: string | null
          id: string
          job_title?: string | null
        }
        Update: {
          created_at?: string
          full_name?: string | null
          id?: string
          job_title?: string | null
        }
        Relationships: []
      }
      trip_stops: {
        Row: {
          id: string
          kind: string
          name: string
          stop_time: string | null
          trip_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          kind: string
          name: string
          stop_time?: string | null
          trip_id: string
        }
        Update: {
          id?: string
          kind?: string
          name?: string
          stop_time?: string | null
          trip_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "trip_stops_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      trips: {
        Row: {
          bus_name: string | null
          bus_type: string
          created_at: string
          delay_minutes: number
          depart_at: string
          destination: string
          eta_at: string
          gps_latitude: number | null
          gps_longitude: number | null
          gps_updated_at: string | null
          id: string
          live_status: string
          operator_id: string
          origin: string
          price: number
          seat_layout: string
          seats_total: number
          status: string
        }
        ComputedFields: never
        Insert: {
          bus_name?: string | null
          bus_type?: string
          created_at?: string
          delay_minutes?: number
          depart_at: string
          destination: string
          eta_at: string
          gps_latitude?: number | null
          gps_longitude?: number | null
          gps_updated_at?: string | null
          id?: string
          live_status?: string
          operator_id: string
          origin: string
          price: number
          seat_layout?: string
          seats_total?: number
          status?: string
        }
        Update: {
          bus_name?: string | null
          bus_type?: string
          created_at?: string
          delay_minutes?: number
          depart_at?: string
          destination?: string
          eta_at?: string
          gps_latitude?: number | null
          gps_longitude?: number | null
          gps_updated_at?: string | null
          id?: string
          live_status?: string
          operator_id?: string
          origin?: string
          price?: number
          seat_layout?: string
          seats_total?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "trips_operator_id_fkey"
            columns: ["operator_id"]
            isOneToOne: false
            referencedRelation: "operators"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      book_seats: {
        Args: {
          _dropoff: string
          _method: string
          _name: string
          _phone: string
          _pickup: string
          _ref: string
          _seats: number[]
          _trip: string
        }
        Returns: string
      }
      book_trip: {
        Args: {
          _dropoff: string
          _method: string
          _name: string
          _phone: string
          _pickup: string
          _ref: string
          _seats: number
          _trip: string
        }
        Returns: string
      }
      get_ticket: {
        Args: { _code: string }
        Returns: {
          bus_name: string
          bus_type: string
          delay_minutes: number
          depart_at: string
          destination: string
          dropoff: string
          eta_at: string
          live_status: string
          operator_name: string
          operator_phone: string
          origin: string
          passenger_name: string
          payment_method: string
          payment_status: string
          pickup: string
          pickup_time: string
          seat_numbers: number[]
          seats: number
          status: string
          ticket_code: string
          total: number
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_operator_member: { Args: { _op: string }; Returns: boolean }
      is_trip_member: { Args: { _trip: string }; Returns: boolean }
      operator_approved: { Args: { _op: string }; Returns: boolean }
      register_operator: {
        Args: { _name: string; _phone: string }
        Returns: string
      }
      search_trips: {
        Args: { _date: string; _from: string; _to: string }
        Returns: {
          bus_name: string
          bus_type: string
          depart_at: string
          destination: string
          dropoffs: string[]
          eta_at: string
          id: string
          operator_name: string
          origin: string
          pickups: string[]
          price: number
          seats_left: number
          seats_total: number
        }[]
      }
      seats_left: { Args: { _trip: string }; Returns: number }
      taken_seats: { Args: { _trip: string }; Returns: number[] }
      update_trip_gps: {
        Args: { _latitude: number; _longitude: number; _trip: string }
        Returns: undefined
      }
      verify_passenger_ticket: {
        Args: { _board?: boolean; _token: string; _trip: string }
        Returns: Json
      }
    }
    Enums: {
      app_role: "admin" | "staff"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "staff"],
    },
  },
} as const
