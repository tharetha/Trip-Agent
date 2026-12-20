# Role & Objective
Act as a Principal Full-Stack Systems Architect. Design and implement a software-only, operator-driven **Fleet Management System (FMS)** module layered directly onto our existing **Bus Booking System**. 

There is **no in-vehicle IoT/GPS hardware**. The source of truth is driven by **back-office operators** (who onboard buses, manage maintenance, and assign resources to scheduled trips) and **bus crews** (drivers and optional conductors using a dedicated mobile app to update trip/bus statuses in real time).

---

# 1. Core Architectural & Integrity Rules
Enforce the following invariants across the database schema, backend API, and UI:

1. **Strict Bus State Machine (Mutually Exclusive States):**
   - `AVAILABLE` (Ready at terminal for assignment)
   - `ASSIGNED` (Allocated to an upcoming scheduled trip)
   - `AT_DEPARTURE_STATION` (Checked in at origin terminal; boarding active)
   - `EN_ROUTE` (Departed origin; in transit)
   - `ARRIVED` (Completed trip at destination; triggers turnaround before returning to `AVAILABLE`)
   - `IN_MAINTENANCE` (Locked from all new trip assignments)
   - *Rule:* State transitions must follow strict linear validation (`ASSIGNED -> AT_DEPARTURE_STATION -> EN_ROUTE -> ARRIVED -> AVAILABLE`). Only back-office operators may perform emergency overrides (which must require a `reason_code` and write to an immutable audit log).

2. **Resource Allocation & Conflict Prevention:**
   - Operators assign a **Bus (by Number Plate)**, a **Driver**, and an **optional Conductor** to a scheduled trip.
   - **Hard Locks:** Block assignment if the bus is `IN_MAINTENANCE`, if the bus/driver/conductor has an overlapping trip window, or if the bus's `current_terminal_id` does not match the trip's origin terminal without sufficient turnaround/deadhead buffer.
   - **Booking Sync / Bus Swap:** If an assigned bus is moved to `IN_MAINTENANCE` before departure, provide an atomic **"Swap Bus"** workflow that transfers existing passenger seat bookings to another `AVAILABLE` bus with a compatible seat layout.

3. **Hardware-Free Distance (km) & Operating Hours Integrity:**
   - **Odometer Continuity:** Every bus tracks `current_odometer_km` (initialized during onboarding). Crew must input `start_odometer` at pre-trip/departure and `end_odometer` upon `ARRIVED`. Enforce `end_odometer >= start_odometer >= bus.current_odometer_km`.
   - **Anomaly Flagging:** Cross-check `(end_odometer - start_odometer)` against the route's baseline distance (`planned_km`). If variance exceeds ±10%, save the entry, flag it for operator review, and do not fail the crew's check-in.
   - **Hour Calculations:** 
     - `Driving Hours` = `arrived_at - departed_at`
     - `Station/Boarding Hours` = `departed_at - station_arrived_at`
     - `Maintenance Downtime` = `resolved_at - maintenance_started_at`

4. **Crew App Offline-First & Concurrency Resilience:**
   - **Shared Trip State:** Both Driver and Conductor see the same active trip. Use optimistic locking / idempotency keys on status endpoints so if both tap "Departed" simultaneously, only one transition executes and both apps sync via WebSockets/polling.
   - **Offline Queueing:** If cellular connectivity drops on highways, the mobile client queues status transitions locally with the **exact device timestamp (`device_timestamp`)** and syncs chronologically upon reconnection alongside `server_received_at`. Capture a single low-power GPS coordinate (`tap_lat_lng`) strictly at the moment of button tap for soft location verification.

---

# 2. Functional Modules to Build

## Module A: Fleet Onboarding (Bulk File Upload & Manual Entry)
Operators must be able to register their existing fleet into the system via two methods:
1. **Bulk Fleet Import (CSV / Excel `.xlsx`):**
   - Provide a downloadable template with columns: `plate_number` (unique identifier), `make_model` (e.g., Scania Marcopolo, Yutong ZK6122), `year_of_manufacture`, `seat_capacity`, `seat_layout_code` (maps to booking system seat maps), `initial_odometer_km`, `initial_engine_hours` (optional, default 0), `service_interval_km` (e.g., 10000), `current_terminal_code`, and `notes/identifiers` (e.g., fleet number, color, chassis/VIN).
   - **Validation & Preview Step:** Parse the uploaded file, normalize `plate_number` (uppercase, stripped whitespace), validate against duplicate plates in the DB or file, verify valid seat layout codes, and show a row-by-row validation preview (highlighting errors vs. valid rows) before committing in a single database transaction.
2. **Manual Bus Creation & Editing Form:**
   - Single-bus creation form with the exact same fields and validation rules, plus ability to attach compliance expiry dates (insurance, road fitness certificate) and edit non-audit metadata.

## Module B: Operator Command Dashboard
- **Live Fleet Matrix:** Real-time board filterable by status (`AVAILABLE`, `ASSIGNED`, `AT_DEPARTURE_STATION`, `EN_ROUTE`, `ARRIVED`, `IN_MAINTENANCE`) and terminal. Show bus plate, model, assigned crew, current route, schedule variance (e.g., "Departed 10m late"), and maintenance health progress bar (`km_since_last_service / service_interval_km`).
- **Trip Dispatch & Crew Assignment Console:** Interface to pair scheduled booking trips with an available bus plate, driver, and optional conductor.
- **Maintenance & Breakdown Manager:** Workflow to log routine service or breakdowns (triggered by operator or crew emergency alert), capturing issue category, cost, and resolution timestamp.

## Module C: Crew Mobile App Endpoints & UI Flow
- **My Assigned Trips:** Displays upcoming and active trips with Bus Plate, Route, Departure Time, and Passenger Manifest/Ticket verification list.
- **Single-Tap Linear Status Controls:**
  1. `Arrived at Departure Station` (unlocks boarding)
  2. `Start Trip / En Route` (requires `start_odometer`, triggers passenger departure notification hook)
  3. `Arrived at Destination` (requires `end_odometer`, updates bus odometer/location, closes trip)
  4. `Report Breakdown / Emergency` (always visible; alerts operator immediately)

## Module D: Weekly Bus-by-Bus Decision Reports
Generate an automated weekly summary (UI table + CSV/PDF export) grouped by `bus.plate_number` covering any selected 7-day window:
- **Total Kilometers Travelled** (and delta vs. fleet average)
- **Total Trips Completed**
- **Hours Breakdown:** Active Driving Hours vs. Station/Boarding Hours vs. Maintenance Downtime Hours
- **Seat Utilization / Load Factor (%):** `(Total Tickets Sold on Bus / Total Seat Capacity Offered) * 100`
- **Unit Economics:** Gross Ticket Revenue generated by the bus minus logged Maintenance Costs
- **On-Time Performance (OTP %):** % of trips departed and arrived within 15 minutes of schedule

---

# 3. Database Schema & Deliverables
Please execute this implementation in structured phases:
1. **Database Schema (SQL / ORM Migrations):** Define `buses`, `crew_members`, `trip_assignments`, `bus_status_audit_logs`, and `maintenance_records` with proper foreign keys, indexes on `(bus_id, timestamp)` and `plate_number`, and constraints.
2. **Backend API & Service Layer:** Implement the bulk CSV/XLSX parser/validator, state-machine transition service (with idempotency and audit logging), crew assignment conflict checker, and weekly report aggregation queries.
3. **Frontend Components:** Build the Operator Fleet Dashboard (including bulk upload modal with validation preview, live status board, dispatch modal, and weekly analytics report) and the Crew Mobile Trip Execution screen.

Ask any clarifying questions about our existing booking database schema (`trips`, `routes`, `terminals`, `seat_layouts`) and tech stack before writing code.
