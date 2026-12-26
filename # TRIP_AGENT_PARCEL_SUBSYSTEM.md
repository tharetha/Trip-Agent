# TRIP AGENT — PARCEL TRACKING & DELIVERY MODULE
## Build Specification for AI Agent

---

## 1. CONTEXT: EXISTING SYSTEM

You are building on top of Trip Agent, a bus booking and operations platform for Zambia. The existing system already has:

**Roles:**
- **Operator**: Bus company. Signs up, manages fleet, creates trips, views financials.
- **Dispatcher**: Booth agent at each terminal/station. Manages trip status (marking departed, arrived), handles passenger boarding, manages all operator operations at that terminal.
- **Driver**: Drives the bus. Scans passenger tickets at boarding and arrival.
- **Conductor**: Assists driver. Scans passenger tickets at boarding and arrival.
- **Traveller (Passenger)**: Books trips, tracks bus via GPS in-app.

**Existing Entities (assumed):**
- Operator — bus company
- Fleet / Vehicle — buses owned by operator
- Terminal / Station — physical locations
- BusTrip — a scheduled or ad-hoc trip (origin, destination, vehicle, driver, conductor, departure time, status)
- PassengerTicket — booked seat, scanned at boarding/arrival
- GPSFeed — live location stream per bus/trip
- TripStatus — enum: scheduled, boarding, departed, arrived

**Existing GPS Tracking:**
- Every active BusTrip has a live GPS feed.
- Travellers can see their booked trip's bus on a live map in-app.
- This GPS is the sole source of truth for vehicle location. No separate parcel tracking hardware.

---

## 2. NEW FEATURE: PARCEL MODULE

### 2.1 Objective
Digitize the current informal bus-parcel system (marker on parcel, conductor calls number) into a tracked, notifiable, scannable parcel delivery service layered on existing bus trips.

### 2.2 Core Principles
1. No new hardware. Parcel location = bound trip's GPS.
2. QR code is the physical-to-digital bridge. Printed on an invoice stuck to the parcel.
3. Dispatcher is the parcel owner at the terminal. They register, confirm arrival, and complete pickup.
4. Conductor/Driver only scan at loading. They don't manage parcels otherwise.
5. Recipient gets proactive notifications so they can schedule pickup.
6. Payment is either sender-paid or receiver-paid (COD), chosen at registration.
7. **Recipient identity is phone OR email.** Either can be used for tracking and notifications. Phone remains primary; email is a first-class alternative.

---

## 3. DATA MODEL

### 3.1 Parcel
- `id` (UUID) — also the human-readable tracking ID (e.g. TA-2026-004821)
- `operator_id` (FK to Operator)
- `sender_name` (string)
- `sender_phone` (string)
- `sender_email` (string, nullable)
- `receiver_name` (string)
- `receiver_phone` (string) — PRIMARY TRACKING CREDENTIAL
- `receiver_email` (string, nullable) — SECONDARY TRACKING CREDENTIAL (email OTP + email notifications)
- `origin_terminal_id` (FK to Terminal)
- `destination_terminal_id` (FK to Terminal)
- `weight_kg` (decimal)
- `dimensions` (string, nullable, e.g. "30x20x15")
- `fee_amount` (decimal)
- `payment_model` (enum: `sender_pays`, `receiver_pays`) — chosen by dispatcher at registration
- `cod_amount` (decimal, nullable) — if `receiver_pays`, amount to collect at pickup
- `status` (enum — see state machine below)
- `notes` (string, nullable)
- `created_by` (FK to Dispatcher)
- `created_at` (timestamp)
- `updated_at` (timestamp)

**Payment fields (see §7.2):**
- `payment_status` (enum: `unpaid`, `collected`, `refunded`)
- `paid_at` (timestamp, nullable)
- `paid_by` (enum, nullable: `sender`, `receiver`)
- `payment_method` (enum, nullable: `cash`, `mobile_money`, `card`)

### 3.2 ParcelTripBinding
- `id` (UUID)
- `parcel_id` (FK to Parcel)
- `trip_id` (FK to BusTrip) — the bus trip carrying this parcel
- `boarded_at` (timestamp) — when conductor/driver scanned QR at loading
- `alighted_at` (timestamp, nullable) — when dispatcher confirmed at destination
- `transfer_of` (FK to ParcelTripBinding, nullable) — if this is a transfer leg

A parcel can have multiple bindings if the route requires a bus change. The chain is linked via `transfer_of`.

### 3.3 TrackingEvent
- `id` (UUID)
- `parcel_id` (FK to Parcel)
- `timestamp`
- `type` (enum: `created`, `loaded`, `in_transit`, `arrived`, `ready_for_pickup`, `picked_up`, `exception`, `resolved`)
- `location_lat` (decimal, nullable) — copied from trip GPS at event time
- `location_lng` (decimal, nullable)
- `terminal_id` (FK to Terminal, nullable)
- `description` (string) — human-readable, e.g. "Loaded onto UBZ #42"
- `actor_id` (FK to User, nullable)
- `actor_role` (enum, nullable: `dispatcher`, `conductor`, `driver`, `system`, `recipient`)

### 3.4 ParcelInvoice
- `id` (UUID)
- `parcel_id` (FK to Parcel) — 1:1
- `qr_value` (string) — the QR payload
- `pdf_url` (string) — generated PDF for printing
- `printed_at` (timestamp, nullable)

### 3.5 ExceptionTicket
- `id` (UUID)
- `parcel_id` (FK to Parcel)
- `type` (enum: `damaged`, `lost`, `not_reachable`, `wrong_terminal`, `cod_dispute`, `other`)
- `description` (string)
- `status` (enum: `open`, `in_progress`, `resolved`)
- `created_by` (FK to User)
- `created_at` (timestamp)
- `resolved_by` (FK to User, nullable)
- `resolved_at` (timestamp, nullable)
- `resolution_notes` (string, nullable)

### 3.6 Notification (log)
- `id` (UUID)
- `parcel_id` (FK to Parcel)
- `channel` (enum: `push`, `sms`, `whatsapp`, `email`)
- `recipient_phone` (string, nullable — used for SMS/WhatsApp/push)
- `recipient_email` (string, nullable — used for email)
- `message` (string)
- `sent_at` (timestamp)
- `status` (enum: `queued`, `sent`, `delivered`, `failed`)

### 3.7 TrackingOTP (for web tracking auth)
- `id` (UUID)
- `parcel_id` (FK to Parcel)
- `channel` (enum: `sms`, `email`)
- `recipient_phone` (string, nullable)
- `recipient_email` (string, nullable)
- `otp_hash` (string) — hashed 6-digit code
- `expires_at` (timestamp) — 5 minutes from creation
- `attempts` (integer, default 0) — max 3 per parcel per hour
- `verified_at` (timestamp, nullable)
- `created_at` (timestamp)

---

## 4. STATE MACHINE
created -> loaded -> in_transit -> arrived -> ready_for_pickup -> picked_up
(Any of these can transition to: exception -> resolved)

**Transitions and Triggers:**

- **created → loaded**: Conductor/driver scans QR at loading bay. *Who: Conductor/Driver.*
- **loaded → in_transit**: Dispatcher marks trip as departed. *Who: Dispatcher (origin). SYSTEM-DERIVED.*
- **in_transit → arrived**: Dispatcher marks trip as arrived. *Who: Dispatcher (destination). SYSTEM-DERIVED.*
- **arrived → ready_for_pickup**: Dispatcher scans parcel QR at destination terminal. *Who: Dispatcher (destination).*
- **ready_for_pickup → picked_up**: Dispatcher scans QR at pickup counter + records COD if applicable. *Who: Dispatcher (destination).*
- **any → exception**: Dispatcher flags issue, or recipient reports via web. *Who: Dispatcher or Recipient.*
- **exception → resolved**: Dispatcher marks resolved. *Who: Dispatcher.*

> **CRITICAL RULE:** `in_transit` and `arrived` are derived from trip status. The dispatcher does NOT manually set these on the parcel. They happen automatically when the trip status changes. The dispatcher's only manual parcel actions are: scan to load (conductor's job), scan to confirm arrival (`ready_for_pickup`), scan to complete pickup.

---

## 5. DISPATCHER APP — PARCEL WORKFLOW

### 5.1 Book a Parcel Flow (Origin Terminal)

Dispatcher taps **"Book Parcel"** (in the Book section of their app):

**Step 1: Enter details**
- Receiver name
- Receiver phone (required — primary tracking credential)
- **Receiver email (optional — secondary tracking credential; enables email OTP tracking + email notifications)**
- Sender name
- Sender phone
- **Sender email (optional)**
- Destination terminal (select from list)
- Weight (kg)
- Dimensions (optional)
- Notes (optional)
- Payment model:
  - Sender pays (fee collected now)
  - Receiver pays (COD — enter amount to collect at pickup)
- Fee amount (auto-calculated from weight + zone, editable)

**Step 2: Choose bus/trip**
- System shows available trips from `origin_terminal` to `destination_terminal` (or nearest transfer point)
- Dispatcher selects the specific bus/trip
- If no direct trip: system suggests transfer route, dispatcher confirms

**Step 3: Confirm and Generate**
- System creates Parcel record (`status = created`)
- System creates ParcelInvoice (generates QR + PDF)
- System sends SMS to receiver: *"Your parcel TA-2026-XXXXX is booked. Departs [time] on [bus]. Track: tripagent.com/track"*
- **If receiver_email is provided, system also sends the same notification via email.**
- If `sender_pays`: payment recorded as collected
- Output: Invoice PDF ready to print (thermal or A5). Dispatcher prints, sticks QR label on parcel.

### 5.2 Scan Flow (Context-Aware)

The dispatcher has a persistent **Scan** button (camera or manual ID entry). The action is inferred from the parcel's current status:

- If parcel status is `arrived`: scan flips to `ready_for_pickup`
- If parcel status is `ready_for_pickup`: scan flips to `picked_up` (if `receiver_pays`, prompt for COD amount)

### 5.3 Terminal Dashboard (Dispatcher Home Screen)

**Parcels tab shows:**
- **To Load** (`created`, awaiting conductor scan): list with ID, destination, weight, receiver phone, **receiver email (if present)**
- **Arrived — Awaiting Scan** (`arrived`): list of parcels that need physical confirmation
- **Ready for Pickup** (`ready_for_pickup`): list with receiver phone, **receiver email (if present)**
- **Exceptions** (`open`): list with type and time

Plus a large **SCAN PARCEL** button always accessible.

### 5.4 Conductor/Driver App — Parcel Action

At loading (before bus departs): a **"Scan Parcels"** button appears. They scan each parcel's QR as it goes into the luggage bay. Each scan flips `created` → `loaded`. That's it. They don't manage parcels after that.

---

## 6. QR CODE AND INVOICE

### 6.1 QR Payload
The QR encodes a short URL: `https://tripagent.com/p/{parcel_id}`

Where `parcel_id` is the human-readable ID (e.g. `TA-2026-004821`).

This URL serves dual purpose:
- Scanned by staff (conductor/dispatcher) opens the staff scan screen pre-filled with the parcel
- Scanned by recipient (if they have the physical invoice) opens the public tracking page

### 6.2 Invoice Layout
TRIP AGENT — PARCEL INVOICE

ID: TA-2026-004821
Operator: UBZ
From: Lusaka Inter-City Terminal
To: Ndola Terminal
Trip: UBZ #42, Departs 14:00
Date: 27 Dec 2026

Receiver: +260 97 123 4567
Email: chanda@example.com
Name: Chanda M.
Weight: 5.2 kg

Fee: K145.00
Payment: Sender (PAID)
[or: Payment: Receiver (COLLECT AT PICKUP) / COD Amount: K145.00]

[QR CODE — 40x40mm minimum]

Track: tripagent.com/p/TA-2026-004821
Printed: 27 Dec 2026, 10:32
Dispatcher: M. Banda (Lusaka Terminal)

Keep this label attached to parcel.
(make a better design)

### 6.3 Generation
- Generated server-side as a PDF (thermal-friendly, 80mm width or A5).
- QR library: any standard (qrcode npm, python-qrcode, etc.)
- The dispatcher's app triggers print via Bluetooth thermal printer or shows a "Print" screen.

---

## 7. PAYMENT MODEL

### 7.1 Options (chosen by dispatcher at registration)

- **`sender_pays`**: Sender pays at registration (origin terminal). Fee recorded as collected. No further payment action needed.
- **`receiver_pays`**: Receiver pays at pickup (destination terminal). `cod_amount` stored. Dispatcher collects cash/mobile money at pickup. System records the collection.

### 7.2 Payment Record (add to Parcel)
- `payment_status`: enum — `unpaid`, `collected`, `refunded`
- `paid_at`: timestamp, nullable
- `paid_by`: enum, nullable — `sender`, `receiver`
- `payment_method`: enum, nullable — `cash`, `mobile_money`, `card`

If `sender_pays`: `payment_status = collected`, `paid_by = sender`, set immediately at registration.
If `receiver_pays`: `payment_status = unpaid` until dispatcher scans at pickup and confirms collection. Then `payment_status = collected`, `paid_by = receiver`.

### 7.3 Financials
- Operator dashboard shows: total parcel revenue, COD collected vs. pending, breakdown by terminal.
- Reconciliation: dispatcher's daily summary includes parcels registered, COD collected, exceptions.

---

## 8. TRACKING

### 8.1 In-App (Registered Users)
If `receiver_phone` matches a registered user's phone **OR `receiver_email` matches a registered user's email**:
- Push notifications on every status change.
- In-app tracking screen: status timeline (vertical, with timestamps), live map (bus GPS position + route polyline — same map component used for trip tracking), ETA at destination terminal, "Arrived — come pick up" banner when `ready_for_pickup`, "Report an issue" button.

### 8.2 Web Tracking (Unregistered Recipients) — Phone OR Email OTP

URL: `tripagent.com/track`

Flow:
1. User enters: parcel tracking ID **and** either their **receiver phone number OR receiver email address** (whichever matches the parcel record).
2. System sends a 6-digit OTP via **SMS to `receiver_phone`** or **email to `receiver_email`** — depending on which credential the user supplied.
3. User enters OTP (5-min expiry, max 3 attempts).
4. OTP verified, short-lived session (30 min).
5. Renders tracking page: status timeline, live map (bus GPS + route), ETA, current status badge, "Report an issue" form (creates ExceptionTicket), operator contact info.

**No account required.** Either the phone number or the email address on the parcel IS the identity. OTP is the auth layer.

**Channel selection rules:**
- If user enters phone → send OTP via SMS.
- If user enters email → send OTP via email.
- If both are on file and user enters both → user chooses preferred channel; default to SMS.
- If user enters a phone that does not match `receiver_phone` AND an email that does not match `receiver_email` → generic failure (do not reveal which field is wrong).

**Rate limits:**
- 5 OTP requests per phone per hour.
- 5 OTP requests per email per hour.
- 3 verification attempts per parcel per hour.

### 8.3 Location Derivation
for parcels tracking we will utilize the built in bus gps system already built for trip agent (app based)# very important before better intergration later

No separate GPS pipeline for parcels. The bus's existing GPS feed is the source.

### 8.4 Transfer Handling
If a parcel requires a bus change (e.g. Lusaka → Kabwe → Ndola):
- Two `ParcelTripBinding` records, linked by `transfer_of`.
- Tracking timeline shows:
14:00 — Loaded onto UBZ #42 (Lusaka to Kabwe)
18:30 — Transferred at Kabwe Terminal
19:00 — Loaded onto UBZ #17 (Kabwe to Ndola)
23:15 — Arrived Ndola Terminal
this is for scheduled segmented trips (where the parcel has to be offloaded and loaded again only ONLY)
- Live map follows the active binding's trip.

---

## 9. NOTIFICATION MATRIX

**Delivery channels:** SMS (primary), **Email (first-class — sent whenever `receiver_email` is present)**, Push (registered users), WhatsApp (optional, high-value for "ready for pickup").

**Rule:** For every notification below marked "SMS", **also send via email if `receiver_email` is present**. For every notification marked "Push", send via email if the recipient is not a registered app user but has an email on file.

| Event | Channels | Message |
|---|---|---|
| **Parcel created** | SMS + **Email** | "Your parcel {ID} is booked. Departs {time} on {bus} from {origin}. Track: tripagent.com/track" |
| **Loaded** | Internal only | No notification needed. |
| **Trip departed (in_transit)** | Push + SMS + **Email** (optional) | "Your parcel {ID} is on the road. ETA {destination}: {eta}" |
| **30 min before ETA** | Push + SMS + **Email** | "Your parcel {ID} is arriving at {terminal} in ~30 min" |
| **Arrived (system)** | Push + SMS + **Email** | "Your parcel {ID} has arrived at {terminal}" |
| **Ready for pickup** | Push + SMS + **Email** + WhatsApp (optional) | "Your parcel {ID} is READY for pickup at {terminal}. Bring your ID." |
| **Picked up** | Push + SMS + **Email** | "Parcel {ID} delivered. Thank you for using Trip Agent." |
| **Exception** | Push + SMS + **Email** + WhatsApp | "Issue with parcel {ID}: {description}. Contact: {operator_phone}" |
| **Exception resolved** | Push + SMS + **Email** | "Issue with parcel {ID} resolved: {resolution}" |

**Gateways:**
- SMS: **Africa's Talking** (or Twilio) — primary for Zambia.
- Email: **SendGrid / Amazon SES / Postmark** — transactional email with delivery tracking.
- Push: **Firebase Cloud Messaging** (Android) + **APNs** (iOS).
- WhatsApp: **Africa's Talking WhatsApp API** (optional, high-value for "ready for pickup").

**Email template requirements:**
- Plain-text + HTML multipart.
- Subject line includes parcel ID and status, e.g. `[Trip Agent] Parcel TA-2026-004821 is ready for pickup`.
- Include tracking link `tripagent.com/track` and operator contact.
- Include unsubscribe/preference note for non-transactional emails only (status notifications are transactional and cannot be unsubscribed).

---

## 10. EXCEPTION HANDLING

### 10.1 Who Can Report
- Dispatcher (at any terminal) from their app
- Recipient from web tracking page ("Report an issue" button — available after phone OR email OTP verification)
- Operator admin from operator dashboard

### 10.2 Resolution Flow
Exception reported. Dispatcher sees it in their Parcels tab under "Exceptions" section. Can add notes, reassign to another trip, mark resolved. Recipient notified of status changes **via SMS and email (if email on file)**. If "lost" or "damaged": operator may file claim, financial record updated (refund/compensation), ticket closed with resolution notes.

### 10.3 SLA (suggested)
- Exception must be acknowledged by operator within **2 hours**.
- Resolution target: **24 hours** for simple issues, **72 hours** for lost/damaged.
- Escalation: if unresolved after 24h, Trip Agent platform support is notified.

---

## 11. API ENDPOINTS

### Public (Web Tracking)
- `POST /api/public/track/otp-request` — body: `parcel_id`, `channel` (`sms` | `email`), `phone` or `email`. Response: `otp_sent: true`, `channel`.
- `POST /api/public/track/otp-verify` — body: `parcel_id`, `channel`, `phone` or `email`, `otp`. Response: `session_token`.
- `GET /api/public/track/{parcel_id}` — auth: `session_token`. Response: `status`, `timeline`, `gps`, `eta`.
- `POST /api/public/track/{parcel_id}/issue` — auth: `session_token`. Response: `ticket_id`.

### Staff (Dispatcher / Conductor / Driver)
- `POST /api/staff/parcels` — register parcel (dispatcher)
- `POST /api/staff/parcels/{id}/invoice` — generate/re-fetch invoice PDF
- `POST /api/staff/parcels/{id}/bind` — conductor scans, bind to trip
- `POST /api/staff/parcels/{id}/confirm-arrival` — dispatcher scans at destination
- `POST /api/staff/parcels/{id}/pickup` — dispatcher completes pickup (+ COD)
- `PATCH /api/staff/parcels/{id}/exception` — create exception
- `PATCH /api/staff/exceptions/{id}` — update/resolve exception
- `GET /api/staff/parcels?terminal_id=&status=` — list parcels for terminal
- `GET /api/staff/parcels/{id}` — full parcel detail + timeline
- `GET /api/staff/parcels/{id}/track` — tracking data (same shape as public)

### Operator (Dashboard)
- `GET /api/operator/parcels?from=&to=&status=` — all parcels across terminals
- `GET /api/operator/parcels/finance` — revenue, COD collected, pending
- `GET /api/operator/parcels/exceptions` — all open exceptions

### System (Internal)
- `POST /api/system/trip-status-changed` — webhook: trip status changed, cascade to parcels
- `POST /api/system/gps-tick` — internal: update derived parcel locations

---

## 12. TECHNICAL NOTES

### 12.1 GPS to Parcel (No Extra Infrastructure)
When trip GPS updates, find all active bindings for that trip (`alighted_at` is null). For each, if parcel status is `in_transit`, update the derived location in Redis (or in-memory cache). **Do NOT write every GPS tick to the `TrackingEvent` table.** Only write events on status transitions.

### 12.2 Status Cascade (Trip to Parcel)
When dispatcher marks trip as **DEPARTED**: find all `ParcelTripBindings` for that trip where `alighted_at` is null. For each, update parcel status to `in_transit`, create `TrackingEvent`, send notification (SMS + email if present).

When dispatcher marks trip as **ARRIVED**: find all `ParcelTripBindings` for that trip where `alighted_at` is null. For each, set `alighted_at` to now, update parcel status to `arrived`, create `TrackingEvent`, send notification (SMS + email if present).

### 12.3 OTP (Web Tracking) — Phone OR Email
- 6-digit numeric code, **5-minute expiry**, **max 3 attempts per parcel per hour**.
- Rate-limit: **5 OTP requests per phone per hour**, **5 OTP requests per email per hour**.
- Use a lightweight OTP library (`otpauth` or simple hash comparison in DB).
- **SMS channel:** via Africa's Talking to `receiver_phone`.
- **Email channel:** via SendGrid/SES/Postmark to `receiver_email`.
- Store OTP hash + channel + identifier in `TrackingOTP` table; never log the plaintext OTP.

### 12.4 QR Generation
- Payload: `https://tripagent.com/p/{parcel_id}`
- Error correction: **H (30%)** — parcels get scuffed.
- Min size: **40x40mm** on the printed label.
- Include the parcel ID in human-readable text below the QR (fallback if QR is damaged).

### 12.5 ID Format
`TA-{year}-{sequential}` e.g. `TA-2026-004821`
4-digit sequential per year, zero-padded. Human-readable, easy to type if QR is unreadable. Also used as the URL slug.

### 12.6 Timezone
All timestamps stored in UTC, displayed in **Africa/Lusaka (CAT, UTC+2)**.

---

## 13. EDGE CASES AND RULES

- **Parcel registered but bus is full/cancelled:** Dispatcher reassigns to next trip. New `ParcelTripBinding` created. Old one marked cancelled. Recipient notified (SMS + email).
- **Bus arrives but parcel is missing (lost in transit):** Dispatcher scans other parcels, flags missing one as exception (type: `lost`). Recipient notified (SMS + email).
- **Receiver unreachable at pickup:** Dispatcher marks exception (type: `not_reachable`). Parcel held at terminal for **48h**. If still unclaimed, operator decides (return to sender / dispose).
- **Transfer required but connecting bus is delayed:** Parcel stays `in_transit`. Tracking shows "Waiting for connecting bus at {transfer terminal}". Recipient notified of delay (SMS + email).
- **COD amount disputed at pickup:** Dispatcher marks exception (type: `cod_dispute`). Parcel not released until resolved. Operator admin intervenes.
- **Same receiver phone has multiple parcels:** Each parcel has its own ID. Tracking page shows all parcels for that phone **or email** if they arrive at the same terminal.
- **Parcel exceeds bus luggage capacity:** Dispatcher should not register. System can warn if > X parcels bound to a trip (configurable per operator).
- **Email bounces:** Mark notification `failed`; do not block parcel flow. Recipient can still track via SMS/phone OTP.
- **User attempts OTP with email that is not on file:** Generic failure response; do not reveal whether email or phone was wrong.

---

## 14. WHAT YOU ARE NOT BUILDING

- No separate GPS tracker for parcels
- No door-to-door delivery (terminal-to-terminal only)
- No real-time weight/volume scanning (manual entry)
- No cross-operator parcel routing (each operator's parcels stay on their own buses; transfers only within the same operator's network)
- No insurance/claims automation (manual, operator-level)

---

## 15. BUILD ORDER (SUGGESTED)

1. Data model + migrations (Parcel, ParcelTripBinding, TrackingEvent, ParcelInvoice, ExceptionTicket, TrackingOTP, Notification)
2. Dispatcher: Book Parcel flow (form, choose trip, generate invoice + QR, SMS + email)
3. Conductor: Scan at loading (QR scan, bind to trip, status flip)
4. Trip status cascade (departed/arrived, parcel status auto-update + notifications via SMS + email + push)
5. Dispatcher: Confirm arrival + Pickup (scan, `ready_for_pickup`, `picked_up` + COD)
6. Web tracking page (**phone OTP + email OTP**, live map + timeline)
7. In-app tracking (push notifications + map for registered users)
8. Exception flow (report, ticket, resolve, notify via SMS + email)
9. Operator financials dashboard (parcel revenue, COD reconciliation)
10. Edge cases and hardening (transfers, cancellations, rate limits, QR fallback, email bounce handling)

---

## 16. ACCEPTANCE CRITERIA (DEFINITION OF DONE)

- [ ] Dispatcher can register a parcel, choose a bus, and get a printable invoice with QR
- [ ] Conductor can scan QR at loading; parcel status flips to `loaded`
- [ ] When trip departs, all bound parcels auto-transition to `in_transit` with live GPS
- [ ] When trip arrives, all bound parcels auto-transition to `arrived`
- [ ] Dispatcher can scan at destination to confirm `ready_for_pickup`
- [ ] Dispatcher can scan at pickup to complete `picked_up` (with COD collection if applicable)
- [ ] Recipient receives SMS at: booking, departure, arrival, ready-for-pickup, delivered
- [ ] **Recipient receives email at: booking, departure, arrival, ready-for-pickup, delivered (when `receiver_email` is present)**
- [ ] Unregistered recipient can track via `/track` with **phone + SMS OTP OR email + email OTP**
- [ ] Live map shows bus position for any bound parcel in transit
- [ ] Exception can be reported by dispatcher or recipient, resolved by dispatcher
- [ ] Operator dashboard shows parcel revenue and COD reconciliation
- [ ] Transfer parcels (2+ legs) show correct chained timeline
- [ ] QR is scannable after reasonable wear (error correction H)
- [ ] All timestamps are in Africa/Lusaka timezone (CAT, UTC+2)
- [ ] **Email OTP expires in 5 minutes; max 3 attempts per parcel per hour; max 5 OTP requests per email per hour**
- [ ] **OTP request with a non-matching email or phone returns a generic failure (no field disclosure)**

for security once parcel arrives a pickup otp has to be sent to the receiver which should be provided to the dispatcher to verify ownership and get the parcel

[IMPORTANT_NOTE]: this document serves as an idea only building this system should be modeled around the existing infrastruture of trip agent, first understand the existing eco system and then decide how to build not strictly what is defined here but the end goal is the same

[NOTE]: "/track" is for unregistred user it should be a simple web page (like the one delhiverey in india has to show live map and location of the parcel), then registered users  should be able to see their parcels via the track section add an option button for parcels, then if they have live parcels then show a nice map wthe location of the bus where the parcel is, with metrics like ETA, next stop and tracking line like this
[1] loaded: parcel scanned and loaded on bus
 |departed: parcel on the bus and bus has departed for the destination
 |
 |
[2] in route: 
 |
[3] arrived: parcel arrived at the destination terminal
 |
 |
[4]ready_for_pickup: parcel has been scanned at local terminal and is ready for pickup
 |
 |
[5]picked_up: parcel has been picked up by the receiver, thank you.

| should be a green progress line showing at what stage the parcel is
[] should be circular once green status passes it it should be have a green dot inside the circle
{but just design it well}
