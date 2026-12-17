TRIP AGENT
MASTER DATABASE MIGRATION & ARCHITECTURE MODIFICATION SPECIFICATION

Project: Trip Agent
Document type: Technical implementation mandate
Implementation: Existing application modification
Priority: High
Primary systems affected: Database, routing, booking, seat allocation, fare engine, payments, QR ticketing and operator management.

1. PROJECT OBJECTIVE

You are the lead software architect, database engineer and backend implementation agent responsible for modifying the existing Trip Agent application.

Your assignment is to transform the existing booking architecture into a route-stop-aware, segment-based booking and fare management system.

This is NOT a request to build a new application.

You must inspect and modify the existing Trip Agent project while preserving its current functionality, database relationships, customer accounts, operator accounts, booking history, payment records, tickets and administrative functionality.

The new system must support:

Multiple intermediate stops along a bus route.
Passengers boarding and disembarking at different stops.
Multiple passengers using the same physical bus seat on different non-overlapping journey segments.
Automatic seat availability calculations based on the selected journey.
Segment-based fare calculation.
Exact reconciliation of all consecutive segment fares to the original full-route fare.
Independent passenger bookings and QR tickets.
Accurate operator passenger manifests.
Database-level protection against overlapping seat allocations.
Safe migration of all existing production data.
1.1 Core business example

A bus operates:

Solwezi → Kitwe → Ndola → Kapiri Mposhi → Lusaka.

Suppose the bus has 40 physical seats.

Passenger A books seat 12:

Solwezi → Ndola.

Passenger B books seat 12:

Ndola → Lusaka.

Both bookings must be allowed because the passengers are travelling on different, non-overlapping portions of the same journey.

However, Passenger C must not be able to book seat 12 from Kitwe to Lusaka because that journey overlaps with Passenger A's allocation.

The same principle must work for every seat, route, operator and scheduled departure.

2. NON-NEGOTIABLE IMPLEMENTATION PRINCIPLES
Work with the existing application.
Inspect the existing schema before creating new tables.
Extend existing structures wherever possible.
Avoid duplicate database entities.
Preserve existing customer and operator accounts.
Preserve historical bookings, tickets and payments.
Do not delete production records.
Do not weaken existing authentication or authorization.
Do not bypass existing payment verification.
Do not rely exclusively on frontend seat availability checks.
Enforce allocation conflicts at database level.
Preserve existing full-route booking functionality.
Keep historical fare amounts unchanged.
Make migrations version-controlled and auditable.
Test all changes before production rollout.
Never claim successful implementation without actual test and reconciliation results.
3. PHASE ZERO: EXISTING SYSTEM DISCOVERY

Before writing or executing migrations, inspect the complete existing project.

Do not assume the current database structure.

3.1 Database audit

Identify all existing tables, views, functions, triggers, constraints, indexes and authorization policies related to:

Routes.
Terminals and stations.
Bus operators.
Vehicles.
Vehicle seating configurations.
Scheduled departures.
Stops.
Bookings.
Booking passengers.
Seat reservations.
Seat allocations.
Payments.
Payment transactions.
Tickets.
QR verification.
Cancellations.
Refunds.
Boarding records.
Operator manifests.

Identify existing relationships, primary keys, foreign keys and data dependencies.

3.2 Application audit

Inspect:

Customer booking interface.
Search and trip discovery.
Seat selection interface.
Seat availability services.
Booking backend.
Database RPC functions.
Edge functions, if applicable.
Payment confirmation handlers.
QR ticket generation.
QR verification.
Cancellation workflows.
Operator dashboard.
Administrative dashboard.
Authentication and authorization.

Trace the complete lifecycle of a booking from search to payment, ticket generation, boarding and cancellation.

3.3 Required discovery report

Produce:

Existing database schema inventory.
Existing application architecture diagram.
Existing booking workflow.
Existing seat allocation logic.
Existing fare calculation logic.
Existing payment and ticketing relationships.
Existing RLS policies.
Existing database functions and triggers.
Existing data inconsistencies.
Proposed table-by-table modifications.
Migration risks.
Recommended migration and rollback strategy.

STOP after Phase Zero. Present the audit findings and proposed migration plan before making production-affecting changes.

4. TARGET DATABASE ARCHITECTURE

Adapt the following logical architecture to the actual existing database.

Do not duplicate equivalent tables.

4.1 Routes

A route represents a predefined journey operated by a bus company.

Required logical information:

id
route_name
operator_id
origin
destination
active
created_at
updated_at

The route must support multiple intermediate stops.

A route is not a scheduled departure or a passenger booking.

4.2 Route stops

Introduce or adapt a route_stops structure.

Logical fields:

id
route_id
stop_id
stop_sequence
default_arrival_time
default_departure_time
is_origin
is_destination
active
created_at
updated_at

Requirements:

Each stop belongs to a route.
Stops must have an explicit sequence.
Sequence numbers must be unique within a route.
Origin must precede destination.
Intermediate stops must be supported.
Existing terminal records should be reused.
Historical bookings must not be affected by route edits.

Do not infer intermediate stops from route names.

If an existing route only has origin and destination information, migrate those two stops and flag the route for operator configuration.

4.3 Scheduled trips

Introduce or adapt scheduled_trips.

A scheduled trip represents an actual departure on a particular date using a particular vehicle.

Logical fields:

id
route_id
operator_id
vehicle_id
travel_date
departure_time
status
created_at
updated_at

Each scheduled trip must have independent seat availability.

The same route may have several departures using different buses or departure times.

4.4 Scheduled trip stops

Introduce or adapt trip_stops.

This structure represents the actual stops for an individual scheduled trip.

Logical fields:

id
scheduled_trip_id
route_stop_id
stop_id
stop_sequence
scheduled_arrival_time
scheduled_departure_time
actual_arrival_time
actual_departure_time
stop_status

The scheduled trip's stop sequence must be the authoritative source for booking and allocation calculations.

Route stops define the standard route.

Trip stops define the actual ordered stops for a particular departure.

4.5 Vehicles and physical seats

Inspect the existing vehicle architecture.

Ensure every physical seat has a stable identifier.

Logical seat fields:

id
vehicle_id
seat_number
seat_type
deck, where applicable
active
created_at
updated_at

A physical seat belongs to a vehicle, not to a passenger or individual booking.

Seat identity must remain stable across scheduled trips using the same vehicle.

5. SEGMENT-BASED SEAT ALLOCATION ENGINE

This is the most important architectural modification.

Introduce or adapt a seat_allocations table.

Each allocation represents a passenger's right to occupy a particular physical seat for a specific portion of a scheduled journey.

Required logical fields:

id
scheduled_trip_id
vehicle_seat_id
booking_id
booking_passenger_id, if applicable
pickup_trip_stop_id
dropoff_trip_stop_id
pickup_stop_sequence
dropoff_stop_sequence
allocation_status
hold_expires_at
confirmed_at
released_at
created_at
updated_at

Use foreign keys to connect allocations to actual scheduled trip stops.

Use immutable or validated stop-sequence snapshots where necessary for historical consistency.

Do not use free-text stop names for conflict detection.

5.1 Journey interval model

Represent each passenger's journey using a half-open interval:

[pickup_sequence, dropoff_sequence)

Example:

Passenger	Journey	Interval
A	Solwezi–Ndola	[1, 3)
B	Ndola–Lusaka	[3, 5)
C	Kitwe–Lusaka	[2, 5)

Passenger A and B can share the same physical seat.

Passenger C cannot share seat 12 with Passenger A because their journeys overlap.

5.2 Mandatory overlap rule

Use the following logic:

sql
existing.pickup_stop_sequence < requested.dropoff_stop_sequence
AND
requested.pickup_stop_sequence < existing.dropoff_stop_sequence


If both conditions are true, the allocations overlap.

The requested seat must be rejected.

If either condition is false, the allocations do not overlap.

This rule must be applied to:

Search availability.
Seat selection.
Temporary seat holds.
Checkout.
Payment confirmation.
Booking modification.
Cancellation.
Administrative allocation.
5.3 Database-level concurrency protection

If the application uses PostgreSQL, implement appropriate database-level protection using:

Integer range types.
GiST indexes.
Exclusion constraints.
Transactional allocation functions.

The intended protection is:

For the same scheduled trip and physical seat, active allocations must not have overlapping journey intervals.

The protected states must include active temporary holds and confirmed reservations.

Released, cancelled and expired allocations must not block new bookings.

Use a partial exclusion constraint or an equivalent robust database mechanism.

Do not rely on ordinary SELECT queries alone to protect concurrent bookings.

5.4 Temporary seat holds

Implement temporary seat reservations.

Process:

Customer selects a seat.
Backend validates the requested journey.
Backend creates a temporary allocation.
The hold receives an expiry timestamp.
Other customers cannot reserve overlapping segments.
Successful payment converts the hold into a confirmed allocation.
Failed payment or expiry releases the allocation.

Important:

An expired timestamp does not automatically remove a record from a PostgreSQL exclusion constraint.

Implement explicit expiration and reconciliation processing.

The booking transaction must also handle stale holds safely.

Do not use volatile time-dependent predicates in exclusion constraints.

6. BOOKING TRANSACTION ARCHITECTURE

Modify the existing booking service.

The complete allocation operation must be transactional.

Required sequence:

Identify scheduled trip.
Validate pickup stop.
Validate destination stop.
Confirm both stops belong to the scheduled trip.
Confirm pickup precedes drop-off.
Identify the assigned vehicle.
Identify the requested physical seat.
Expire applicable stale holds.
Check for conflicting allocations.
Calculate the passenger fare.
Create the temporary seat hold.
Complete the existing payment workflow.
Convert the hold to a confirmed allocation.
Generate or confirm the passenger ticket.

Ensure payment callbacks are idempotent.

A payment retry must not create duplicate bookings, allocations or tickets.

If the database rejects an allocation due to overlap, return a clear seat-unavailable response.

Do not expose raw database errors to customers.

7. SEGMENT-BASED FARE ENGINE

This is a mandatory part of the new architecture.

Trip Agent must calculate fares according to the actual journey segments travelled.

However, the complete consecutive segment fare schedule must add up exactly to the operator-configured original full-route fare.

7.1 Master full-route fare

The original full-route fare must remain the master pricing reference.

Example:

Solwezi → Lusaka.

Operator-configured full-route fare:

ZMW 500.

The system must distribute this amount across consecutive journey segments.

7.2 Segment fare configuration

Introduce or adapt a route_segment_fares or equivalent structure.

Logical fields:

id
route_id
origin_stop_id
destination_stop_id
segment_fare
currency
fare_version
effective_from
effective_until
active
created_at
updated_at

Use existing operator and fare relationships wherever possible.

The operator or authorized administrator must be able to configure the distribution.

7.3 Fare distribution example

Original full-route fare: ZMW 500.

Consecutive segment	Fare
Solwezi–Kitwe	ZMW 150
Kitwe–Ndola	ZMW 100
Ndola–Kapiri Mposhi	ZMW 100
Kapiri Mposhi–Lusaka	ZMW 150
TOTAL	ZMW 500

The total must match the original full-route fare exactly.

The system must reject any fare configuration where the sum of consecutive segment fares differs from the master full-route fare.

Use integer minor currency units or an equivalent exact-decimal representation.

Avoid floating-point arithmetic.

7.4 Passenger fare calculation

A passenger pays only for the segments between their pickup and destination.

Formula:

Passenger fare = SUM(consecutive segment fares between pickup and destination)

Examples:

Passenger journey	Fare
Solwezi–Kitwe	ZMW 150
Kitwe–Ndola	ZMW 100
Solwezi–Ndola	ZMW 250
Ndola–Lusaka	ZMW 250
Kitwe–Lusaka	ZMW 350
Solwezi–Lusaka	ZMW 500

Do not charge every passenger the full-route fare.

Do not independently estimate intermediate fares as arbitrary percentages of the full-route price.

Use configured consecutive segment fares.

7.5 Full-route fare reconciliation

Implement the mandatory validation:

SUM(all consecutive segment fares) = original full-route fare

This validation must occur before publishing or activating a fare configuration.

For example:

Original fare: ZMW 500.
Configured segment total: ZMW 480.
Difference: ZMW -20.
Status: Invalid.

Publishing must be blocked until the difference is zero.

If the operator changes the master full-route fare, require a new reconciled fare version before activation.

Do not silently change existing confirmed bookings.

7.6 Shared-seat revenue reconciliation

The fare engine must work together with segment-based seat allocation.

Example:

Passenger A:

Solwezi → Ndola.

Fare: ZMW 250.

Passenger B:

Ndola → Lusaka.

Fare: ZMW 250.

Combined revenue from seat 12:

ZMW 500.

This matches the original full-route fare.

The system must correctly calculate the combined revenue when sequential bookings cover the complete route.

Important distinction:

This is a fare reconciliation rule, not a guaranteed revenue rule.

If an intermediate segment remains unoccupied, the operator does not automatically receive the fare for that segment.

Do not invent additional charges to compensate for empty segments.

7.7 Fare versioning

All fare configurations must be versioned.

When an operator changes fares:

Preserve previous fare versions.
Create a new fare version.
Preserve confirmed historical booking amounts.
Store the fare version used at checkout.
Store the actual fare charged.
Preserve currency.
Ensure future bookings use the active version.

Never recalculate historical ticket prices using new fare configurations.

7.8 Fare administration interface

Provide authorized operators with a fare configuration screen.

The interface must display:

Original full-route fare.
All consecutive segments.
Individual segment fares.
Total configured segment fares.
Difference from original fare.
Currency.
Fare version.
Publication status.

The operator must receive a clear validation warning when segment totals do not reconcile.

Publishing must be disabled until the complete schedule is valid.

8. HISTORICAL DATA MIGRATION

Existing production data must be protected.

Do not perform destructive migrations.

8.1 Pre-migration inventory

Record counts for:

Routes.
Operators.
Vehicles.
Seats.
Scheduled trips.
Bookings.
Confirmed bookings.
Cancelled bookings.
Tickets.
Payments.
Active reservations.

Save the audit results.

8.2 Route migration

For each existing route:

Preserve the existing route ID.
Identify origin and destination.
Identify existing intermediate terminals.
Construct the ordered stop sequence.
Reuse existing terminal records.
Avoid duplicate route records.
Flag incomplete routes for operator configuration.

Never invent missing stops.

8.3 Scheduled trip migration

For every existing departure:

Preserve the existing trip ID where applicable.
Identify its route.
Identify its assigned vehicle.
Create or populate corresponding trip stops.
Preserve departure dates and times.
Retain all existing booking relationships.
8.4 Existing booking migration

For every existing active booking:

Identify its original scheduled trip.
Identify its physical seat.
Resolve its actual pickup point.
Resolve its actual destination.
Map these to scheduled trip stops.
Create the corresponding segment allocation.
Preserve its booking ID.
Preserve its ticket reference.
Preserve payment records.
Preserve its original status and fare.

If an existing booking is a full-route booking, migrate it as a full-route allocation.

If actual boarding or destination information is unavailable, do not assume it.

Quarantine ambiguous records for manual reconciliation and retain their existing seat-blocking protection until resolved.

8.5 Existing fare migration

Preserve all existing fare configurations.

Identify:

Full-route fares.
Intermediate fares, if supported.
Operator-specific fares.
Historical fare amounts.
Currency.
Confirmed booking prices.

Do not overwrite historical prices.

Where existing routes have only a master full-route fare and no segment pricing, prepare an initial segment fare configuration for authorized operator review.

Do not invent or automatically publish segment fare distributions without an approved pricing rule.

8.6 Conflict detection

Before activating new allocation constraints, identify overlapping existing bookings.

Generate a report showing:

Scheduled trip.
Vehicle.
Seat.
Booking references.
Pickup.
Destination.
Conflict reason.
Recommended reconciliation action.

Do not automatically delete, cancel or release conflicting bookings.

Resolve conflicts through an approved administrative process.

9. DATABASE MIGRATION EXECUTION

Use incremental, version-controlled migrations.

Recommended sequence:

Migration	Purpose
001	Schema discovery and migration audit
002	Route-stop structures
003	Scheduled trip stop structures
004	Physical seat reference integrity
005	Segment allocation structures
006	Historical route and trip backfill
007	Existing booking allocation backfill
008	Historical allocation conflict detection
009	Segment fare structures
010	Historical fare mapping and versioning
011	Allocation indexes and constraints
012	Database-level overlap protection
013	Transactional seat allocation functions
014	Fare calculation and reconciliation functions
015	Booking and payment integration
016	Controlled availability engine activation

Adapt migration names and sequence to the actual existing schema.

Every migration must:

Be version-controlled.
Have documented prerequisites.
Have validation queries.
Be tested against a production-like database.
Include a rollback or forward-recovery strategy.
Avoid destructive operations.
Preserve historical relationships.

For irreversible data transformations, document backups and recovery procedures.

Do not claim that a migration is reversible if production data has been discarded or overwritten.

10. AVAILABILITY ENGINE

Modify the existing availability service.

Inputs:

scheduled_trip_id
pickup_trip_stop_id
dropoff_trip_stop_id

Processing:

Resolve pickup sequence.
Resolve destination sequence.
Validate journey order.
Retrieve vehicle seat inventory.
Retrieve active allocations.
Apply overlap detection.
Return available seats.

Availability must be contextual to the selected passenger journey.

For Ndola → Lusaka, seat 12 should be available if its existing allocation is Solwezi → Ndola.

For Kitwe → Lusaka, seat 12 should be unavailable if its existing allocation is Solwezi → Ndola.

The service must distinguish:

Available.
Temporarily held.
Confirmed and unavailable.
Inactive.
Operationally blocked.

Do not expose another passenger's private booking information.

Avoid unnecessary individual network requests for every seat.

11. CANCELLATION AND BOOKING MODIFICATION

Extend existing workflows.

When a booking is cancelled:

Update booking status.
Release its allocation.
Preserve allocation history.
Apply existing refund policies.
Preserve ticket history.
Make the released journey segment available.

When a passenger changes pickup or destination:

Validate new stops.
Calculate new segment.
Recheck availability.
Recalculate fare.
Apply appropriate fare version.
Update allocation transactionally.
Preserve audit history.

Do not release the original allocation until the replacement allocation has been secured, unless the approved business workflow explicitly requires otherwise.

12. PAYMENT INTEGRATION

Preserve the existing payment architecture.

Requirements:

Backend-calculated passenger fare.
Correct currency.
Correct amount passed to payment provider.
Payment callback verification.
Idempotent payment processing.
No duplicate bookings.
No duplicate seat allocations.
No duplicate tickets.
Correct handling of failed payments.
Correct handling of refunds.
Preservation of historical payment records.

Never trust a fare amount supplied directly by the frontend.

The payment amount must match the backend-calculated booking amount and stored fare version.

13. QR TICKETING AND BOARDING

Preserve the existing QR ticket implementation.

Every ticket must reference its own:

Booking ID.
Passenger.
Scheduled trip.
Vehicle.
Physical seat.
Pickup stop.
Drop-off stop.
Allocation.
Unique QR token.

Boarding validation must verify:

Ticket authenticity.
Booking status.
Scheduled trip.
Authorized boarding stop.
Passenger eligibility.
Previous validation status.

Passenger A's boarding and disembarkation must not invalidate Passenger B's subsequent ticket for the same seat.

Do not mark a physical seat permanently occupied simply because a passenger has boarded.

Maintain independent boarding records for each passenger.

14. OPERATOR DASHBOARD MODIFICATIONS

Introduce a Route Passenger Manifest.

For every scheduled trip, operators must see:

Ordered stops.
Passengers boarding at each stop.
Passengers disembarking at each stop.
Seat numbers.
Remaining onboard passengers.
Seats available for subsequent segments.
Booking status.
Payment status.
QR verification status.

Example:

Stop	Boarding	Disembarking	Seat 12
Solwezi	Passenger A	—	A
Kitwe	—	—	A
Ndola	Passenger B	Passenger A	B
Kapiri Mposhi	—	—	B
Lusaka	—	Passenger B	Vacant

Operators must also be able to manage:

Route stops.
Stop sequence.
Scheduled trip stops.
Vehicle assignments.
Vehicle seating inventory.
Fare configurations.

Changes to scheduled stops must be restricted when confirmed bookings exist.

Require an approved rescheduling or passenger-reaccommodation process where necessary.

15. SECURITY AND DATA INTEGRITY

Preserve existing Row Level Security policies and authentication.

Ensure:

Customers access only their authorized booking information.
Operators access only their permitted trips.
Administrators retain existing authorized capabilities.
Customers cannot directly manipulate allocations.
Critical allocation operations execute through trusted backend functions.
Service credentials are never exposed to frontend code.
Payment confirmations cannot be forged.
Customers cannot modify another customer's booking.
Operators cannot modify unauthorized routes or fares.

Apply suitable foreign keys, unique constraints, check constraints and indexes.

Record administrative changes in an audit log.

16. AUTOMATED TESTING REQUIREMENTS

Implement automated database and backend tests.

16.1 Seat allocation tests

Test A: Sequential bookings

Seat 12:

Solwezi → Ndola.

Seat 12:

Ndola → Lusaka.

Expected: Both succeed.

Test B: Overlapping bookings

Seat 12:

Solwezi → Ndola.

Seat 12:

Kitwe → Lusaka.

Expected: Second booking fails.

Test C: Adjacent segments

Seat 12:

Solwezi → Kitwe.

Seat 12:

Kitwe → Ndola.

Expected: Both succeed.

Test D: Same origin

Seat 12:

Solwezi → Kitwe.

Seat 12:

Solwezi → Ndola.

Expected: Second booking fails.

Test E: Same destination

Seat 12:

Kitwe → Lusaka.

Seat 12:

Ndola → Lusaka.

Expected: Second booking fails.

Test F: Cancellation

Cancel an allocation and verify that its segment becomes available.

Test G: Expiry

Expire a temporary hold and verify that the relevant segment becomes available.

Test H: Concurrent requests

Two customers simultaneously request overlapping segments.

Expected: Exactly one succeeds.

Test I: Non-overlapping concurrent requests

Two customers simultaneously request adjacent non-overlapping segments.

Expected: Both succeed.

Test J: Vehicle changes

Change the assigned vehicle and verify that allocations cannot accidentally reference seats belonging to the previous vehicle.

16.2 Fare tests

Test K: Full-route reconciliation

All consecutive segment fares must equal the original full-route fare.

Test L: Intermediate fare

Calculate an intermediate passenger fare by summing constituent segments.

Test M: Full-route passenger

A full-route booking must cost exactly the original master fare.

Test N: Shared-seat revenue

Passenger A travels Solwezi–Ndola for ZMW 250.

Passenger B travels Ndola–Lusaka for ZMW 250.

Combined revenue must equal ZMW 500.

Test O: Invalid fare schedule

A configuration totalling ZMW 480 against a master fare of ZMW 500 must not be published.

Test P: Historical fare preservation

Changing the active fare must not alter confirmed historical booking prices.

Test Q: Payment consistency

Payment amount must match the backend-calculated fare.

Test R: Currency precision

Rounding must not produce unreconciled segment totals.

16.3 System integrity tests

Test S: Historical bookings remain accessible.

Test T: Historical tickets remain verifiable.

Test U: Payment records remain correctly associated.

Test V: Existing full-route bookings continue working.

Test W: Unauthorized users cannot manipulate allocations.

Test X: QR tickets remain independently valid for sequential passengers.

17. PERFORMANCE REQUIREMENTS

Optimize for real-world booking volumes.

Consider:

Composite indexes on scheduled_trip_id and vehicle_seat_id.
GiST indexes for allocation ranges.
Indexes on allocation status.
Indexes on scheduled trip stop sequences.
Efficient bulk seat availability queries.
Transactional allocation functions.
Avoiding unnecessary repeated queries.
Query-plan analysis.
Appropriate pagination.

Test with realistic vehicle seating inventories and booking volumes.

18. DEPLOYMENT AND ROLLOUT

Implement a controlled rollout.

Stage 1: Database preparation

Introduce the new structures and migrations.

Stage 2: Historical data migration

Backfill route stops, scheduled trip stops, allocations and fare configurations.

Stage 3: Reconciliation

Compare historical records and resolve inconsistencies.

Stage 4: Shadow mode

Run the new availability engine alongside the existing engine without allowing it to control production bookings.

Compare the results and investigate differences.

Stage 5: Controlled activation

Enable segment-based bookings for selected test operators or scheduled trips.

Stage 6: Production monitoring

Monitor:

Booking conflicts.
Allocation failures.
Payment consistency.
Fare reconciliation.
QR verification.
Seat availability.
Operator manifests.

Stage 7: Full rollout

Enable the new architecture for all eligible operators.

Keep legacy structures until the new architecture has been fully validated.

Maintain a recovery strategy that preserves bookings created during rollout.

19. REQUIRED IMPLEMENTATION DELIVERABLES

At completion, provide:

Existing database schema audit.
Before-and-after architecture diagram.
Table-by-table migration mapping.
Complete migration files.
Historical data backfill scripts.
Data reconciliation report.
Segment allocation implementation.
Database overlap constraints.
Transactional seat allocation functions.
Modified booking service.
Modified availability engine.
Segment fare calculation implementation.
Full-route fare reconciliation implementation.
Fare versioning implementation.
Modified payment integration.
Modified cancellation and booking modification logic.
QR ticketing integration.
Operator passenger manifest.
Security and RLS changes.
Automated test suite.
Actual test execution results.
Deployment instructions.
Rollback and recovery instructions.
Outstanding risks and incomplete functionality.
20. FINAL ACCEPTANCE CRITERIA

The implementation is complete only when all the following conditions are satisfied.

Database and routing
Existing data is preserved.
Routes support ordered intermediate stops.
Scheduled trips have independent ordered stop sequences.
Physical vehicle seats have stable identifiers.
Seat allocation
Multiple passengers can use the same physical seat on different non-overlapping journey segments.
Overlapping bookings are rejected.
Database-level concurrency protection works.
Temporary holds expire safely.
Cancellation releases the correct segment.
Historical allocations remain auditable.
Fare management
Operators retain control of their full-route master fares.
Segment fares are configurable.
Passenger fares are calculated from consecutive segment prices.
The complete segment fare schedule equals the original full-route fare.
Invalid fare configurations cannot be published.
Sequential passengers sharing a seat generate the combined fare for the segments they cover.
Empty segments do not generate fictitious revenue.
Historical booking prices remain unchanged.
Booking and operations
Existing full-route bookings continue working.
Intermediate-stop booking works.
Payments remain accurate.
QR tickets remain independently valid.
Operators see correct passenger movements.
Existing authentication and authorization remain intact.
Data safety
Migrations have been validated.
Historical bookings have been reconciled.
No production records have been silently deleted.
Recovery procedures are documented.
Critical automated tests pass.
21. FINAL DEVELOPMENT INSTRUCTION

You are modifying an existing production-oriented application.

Do not rebuild Trip Agent.

Do not start by redesigning the frontend.

Begin by auditing the existing schema and architecture.

Present your findings, existing-to-target schema mapping, migration strategy and identified risks.

Wait for approval before executing production-affecting migrations.

Then implement the changes incrementally, preserving existing functionality and historical data.

The final system must support:

Ordered route stops.
Individual scheduled trip stops.
Intermediate passenger journeys.
Reusable physical seats across non-overlapping segments.
Database-enforced prevention of overlapping allocations.
Segment-based passenger fares.
Exact reconciliation of consecutive segment fares to the original full-route fare.
Independent bookings, payments and QR tickets.
Accurate operator passenger manifests.
Safe migration, testing, deployment and recovery.

ULTIMATE BUSINESS OBJECTIVE

Transform Trip Agent into a reliable, route-aware, segment-based bus booking platform where operators can sell individual portions of a journey, maximize utilization of existing physical seats, maintain accurate passenger movements and collect fares that reconcile exactly to their configured full-route pricing.

All changes must be integrated into the existing Trip Agent architecture without sacrificing existing customer, operator, payment, booking or administrative functionality.

Start with Phase Zero: inspect, document and report. Do not modify production data before the migration plan has been reviewed and approved.