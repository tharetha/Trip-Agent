# Phase 2 — customer experience and digital tickets

## Implemented
- Signed-in My Trips with upcoming, completed and cancelled bookings, operator, route, schedule, boarding/drop-off points, seats, reference and payment status.
- Private ticket-code lookup: owners and assigned operator members only. Anonymous lookup and cross-account disclosure are blocked.
- One cryptographically random QR token per booked seat, issued after the existing operator confirms payment. QR payloads contain no passenger information.
- Per-seat ticket PDF download and mobile ticket display. Cancelled/unpaid tickets cannot board.
- Assigned-operator verification with camera scanning, token entry fallback, passenger identity confirmation and atomic individual boarding.
- Cancellation, booking, payment/refund and schedule-change updates in the app; upcoming departure reminders in My Trips.
- GPS adapter with real coordinate fields, server-stamped telemetry, interactive OpenStreetMap location for fresh feeds, and explicit unavailable messaging otherwise. ETA remains operator-provided, not fabricated GPS prediction.

## Verification completed
- Anonymous search → bus selection → exact seats → login handoff preserving seats.
- Signed-in passenger/boarding/payment-reference submission → reservation → operator payment confirmation → two QR tickets → PDF download → My Trips readback → ticket verification.
- Duplicate seat reservation rejected; simultaneous boarding of the same token succeeds exactly once.
- Wrong-trip, unpaid, cancelled, invalid, anonymous and unauthorized boarding rejected.
- Another traveler cannot read the original booking or QR tickets; private pages require sign-in.
- Mobile layouts checked at 390 × 844, with no horizontal overflow; no runtime errors during the journey.
- 13 unit/routing tests pass; cross-account browser integration test retained in the project.

## Remaining external requirements
- Payment capture remains manual, unchanged from Phase 1; real settlement must be confirmed by operators.
- GPS provider/driver telemetry credentials and source are not connected. Integration entry point: `update_trip_gps` as an assigned operator; telemetry must represent actual bus location.
- App-email sender domain and SMS provider are not configured. No send is attempted or claimed. Off-app departure reminders require a configured delivery provider and scheduling.
- Physical mobile-camera acceptance remains to be performed on a real boarding device. Camera-denied fallback and the full token verification flow were tested.
- Passenger names currently follow the existing booking's lead-passenger name for every seat. No Phase 1 passenger model was replaced.
- No Prime, loyalty, rewards, offers or owner-dashboard expansion was performed.
