-- Migration 0028:
-- 1) Grant missing table & sequence privileges for Parcel Tracking & Delivery subsystem
--    (fixes Postgres 42501 "You do not have permission to perform this action" when
--     dispatchers/owners/crew/service_role access parcel tables or parcel_code_seq).
-- 2) Track optional origin/destination stop sequences on parcels for segmented trips.

GRANT USAGE, SELECT, UPDATE ON SEQUENCE public.parcel_code_seq TO service_role;

GRANT ALL ON TABLE
  public.parcels,
  public.parcel_trip_bindings,
  public.parcel_tracking_events,
  public.parcel_exceptions,
  public.parcel_notifications,
  public.parcel_tracking_otps
TO service_role;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.parcels,
  public.parcel_trip_bindings,
  public.parcel_tracking_events,
  public.parcel_exceptions
TO authenticated;

GRANT SELECT ON TABLE public.parcel_notifications TO authenticated;

ALTER TABLE public.parcels
  ADD COLUMN IF NOT EXISTS origin_stop_sequence int,
  ADD COLUMN IF NOT EXISTS destination_stop_sequence int;
