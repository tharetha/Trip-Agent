# FMS Document Management & AI Extraction — Comprehensive Build Plan (Final)

> **Stability rule:** The agent may modify existing FMS code where required, but every phase must leave the system stable and working. Booking/ticketing **write paths** are out of scope and must remain untouched. The passenger-side search **read path** is extended (feature-flagged) as part of the compliance gate. Run the regression checklist (§3.5) after every phase and fix breakage before proceeding.

---

## 1. Scope

**In scope:** Fleet Management System — vehicles, drivers, fleet CSV import (bulk + individual), vehicle/driver/operator documents, AI extraction pipeline, activation/freeze gating, expiry notification system, admin review, scalability path.

**Out of scope — do not touch:** booking creation, payments, ticket issuance, passenger-facing features (except the flag-gated search visibility filter), auth (unless a new permission is needed).

---

## 2. Phase 0 — Analyze the Existing System (mandatory first step)

Read-only. Produce `docs/EXISTING_SYSTEM_ANALYSIS.md`:

1. **Tech stack** — backend framework, DB + ORM, storage, queue (or none), frontend, auth/RBAC, existing AI/OCR.
2. **FMS data model** — `vehicles`, `drivers`, `trips`, `schedules`, `maintenance`, CSV import tables. Columns, enums, relations.
3. **Vehicle status usage** — `available | in_maintenance | booked`: where set, where read, **exact trip/schedule eligibility query**.
4. **Passenger search query** — where trip results are filtered for passenger visibility (this is the read path we will extend, flag-gated).
5. **Fleet CSV import** — endpoint, parser, validation, per-row behavior.
6. **Operator documents** — existing onboarding doc flow, storage path, admin review, linkage to operator.
7. **Storage conventions** — bucket, path patterns, signed URLs.
8. **Admin review UI** — how operator-doc queue is rendered and how decisions persist.
9. **Booking/ticketing write paths** — identify them precisely so they are never touched; note the existing cancellation flow entry point (for admin-triggered cancellation later).
10. **Risk register** — every FMS and search-read touchpoint, with mitigation.

**Gate:** user reviews analysis before Phase 1.

---

## 3. Guiding Principles

1. **FMS-scoped.** Booking/ticketing write paths untouched. Passenger search read path extended flag-gated.
2. **Stable after every phase.** Run §3.5; fix before proceeding.
3. **Feature flag** `FMS_DOCS_AI_ENABLED` gates all new behavior.
4. **Vehicles and drivers share one pipeline** (via `entity_type`); operator docs use the same pipeline for extraction/notification but a separate table and outer-gate policy.
5. **Per-document independence; per-entity atomic freeze.** Good docs store immediately; entity frozen if any required doc is not approved.
6. **AI classifies and extracts; humans resolve ambiguity.** Auto-approve only on high confidence + all rules pass.
7. **>2-page PDF → `needs_review`** before any Azure call.
8. **Delete Azure result immediately after extraction** (retry cron for failures).
9. **Files in object storage, metadata in DB.** Files move from inbox only after approval.
10. **Version, don't overwrite.** Renewals flip `is_current` only on approval.
11. **Expiry derived, not stored.** Daily cron at 06:00 `Africa/Lusaka`.
12. **Tenant isolation** on every query via shared helper.
13. **Provider adapters** from day one; Azure DI is the OCR default, PaddleOCR fallback.
14. **Cost + provider + deletion timestamp logged per job.**
15. **Scale by configuration, not rewrite.**

### 3.5 Regression checklist (after every phase)

- CSV import (vehicle + driver) creates rows correctly (flag off = current behavior).
- Vehicle operational status transitions (`available ↔ in_maintenance ↔ booked`) work.
- Trip/schedule creation eligibility works (flag off = current rule).
- Passenger search results identical to today when flag off.
- Operator onboarding + admin verification unchanged.
- Driver assignability works (flag off = current behavior).
- Booking/ticketing write-path smoke test passes.
- No new errors in logs; migrations reversible.

---

## 4. Data Model

### 4.1 Status columns

**Vehicle operational (existing, untouched):** `available | in_maintenance | booked`.
**Vehicle compliance (new):** `PENDING_DOCS | DOCS_PROCESSING | PENDING_REVIEW | COMPLIANT | BLOCKED | NON_COMPLIANT`.
**Driver status (new):** `PENDING_DOCS | DOCS_PROCESSING | PENDING_REVIEW | ACTIVE | BLOCKED | NON_COMPLIANT`.
**Operator compliance (new column on `operators`):** `COMPLIANT | NON_COMPLIANT | COMPLIANCE_WARNING`.

**Eligibility (flag on):**
```
eligible(vehicle) =
  operator.compliance_status = 'COMPLIANT'
  AND vehicle.operational_status = 'available'
  AND vehicle.compliance_status = 'COMPLIANT'

eligible(driver) =
  operator.compliance_status = 'COMPLIANT'
  AND driver.status = 'ACTIVE'

trip_visible_to_passengers(trip) =
  operator.compliance_status = 'COMPLIANT'
  AND trip.vehicle.compliance_status = 'COMPLIANT'
  AND trip.vehicle.operational_status = 'available'
  AND (trip.driver IS NULL OR trip.driver.status = 'ACTIVE')
  AND trip.status = 'scheduled'
```
Flag off → each reduces to the existing rule.

### 4.2 Required document matrix

**Vehicle (4):** `road_service_licence`, `certificate_of_fitness`, `motor_vehicle_insurance`, `vehicle_registration_road_tax`.
**Driver (3):** `psv_endorsed_licence`, `driving_permit`, `medical_fitness_certificate`.
**Operator (existing set):** PACRA cert, TPIN, tax clearance, PSV operator licence, business licence (confirm exact list from Phase 0).

### 4.3 CSV formats

**Vehicle CSV:** `plate_number, chassis_number, engine_number, make, model, year_of_manufacture, seat_capacity, seat_layout_code, current_terminal_code, colour`.
Dropped from CSV (kept as nullable DB columns with defaults): `initial_odometer_km, initial_engine_hours, service_interval_km, notes`.

**Driver CSV:** `full_name, national_id, licence_number, phone, email` (+ confirm `licence_classes`, `date_of_birth`).

**Import behavior:** preview + validation (uniqueness, required columns, duplicates, format sanity) → rows created with `PENDING_DOCS` when flag on; flag off = current behavior.

### 4.4 New tables

```sql
vehicle_documents (
  id UUID PK, vehicle_id UUID FK, operator_id UUID FK,
  doc_type TEXT, document_number TEXT, issue_date DATE, expiry_date DATE,
  extracted_fields JSONB, extraction_confidence FLOAT,
  validation_status TEXT,   -- auto_approved | needs_review | manually_approved | rejected
  file_path TEXT, is_current BOOLEAN DEFAULT true,
  previous_document_id UUID FK, created_at TIMESTAMPTZ
)

driver_documents (
  id UUID PK, driver_id UUID FK, operator_id UUID FK,
  doc_type TEXT, document_number TEXT, issue_date DATE, expiry_date DATE,
  extracted_fields JSONB, extraction_confidence FLOAT,
  validation_status TEXT, file_path TEXT,
  is_current BOOLEAN DEFAULT true, previous_document_id UUID FK,
  created_at TIMESTAMPTZ
)

fleet_upload_batches (
  id UUID PK, operator_id UUID FK, entity_type TEXT,  -- vehicle | driver | operator
  inbox_path TEXT, total_files INT DEFAULT 0,
  categorized INT DEFAULT 0, extracted INT DEFAULT 0,
  auto_approved INT DEFAULT 0, needs_review INT DEFAULT 0, rejected INT DEFAULT 0,
  status TEXT, created_at TIMESTAMPTZ, completed_at TIMESTAMPTZ
)

fleet_upload_files (
  id UUID PK, batch_id UUID FK, operator_id UUID FK,
  original_filename TEXT, inbox_path TEXT, file_hash TEXT,
  doc_type TEXT, doc_type_confidence FLOAT,
  matched_entity_id UUID FK, match_score FLOAT,
  status TEXT,              -- UPLOADED | CATEGORIZED | EXTRACTED | AUTO_APPROVED |
                            -- NEEDS_REVIEW | REJECTED | UNMATCHED | DUPLICATE
  rejection_reason TEXT, final_path TEXT, created_at TIMESTAMPTZ
)

document_processing_jobs (
  id UUID PK, batch_file_id UUID FK,
  stage TEXT,               -- CATEGORIZE | EXTRACT | MATCH | LINK
  status TEXT,              -- QUEUED | RUNNING | DONE | FAILED | SKIPPED
  provider TEXT, provider_operation_id TEXT,
  provider_result_deleted_at TIMESTAMPTZ,
  cost_usd NUMERIC(10,4), skip_reason TEXT,
  attempts INT DEFAULT 0, error TEXT,
  created_at TIMESTAMPTZ, completed_at TIMESTAMPTZ
)

document_review_items (
  id UUID PK, fleet_upload_file_id UUID FK, operator_id UUID FK,
  entity_type TEXT, matched_entity_id UUID,
  reason TEXT, rule_failures JSONB,
  status TEXT,              -- OPEN | APPROVED | REJECTED | REUPLOAD_REQUESTED | CLOSED
  resolved_by UUID, resolved_at TIMESTAMPTZ, created_at TIMESTAMPTZ
)

entity_compliance_events (
  id UUID PK, entity_type TEXT, entity_id UUID, operator_id UUID,
  from_status TEXT, to_status TEXT, trigger TEXT, trigger_ref UUID,
  created_at TIMESTAMPTZ
)

notifications (
  id UUID PK, operator_id UUID FK, entity_type TEXT, entity_id UUID,
  document_id UUID, doc_type TEXT, threshold_key TEXT,
  notification_type TEXT, title TEXT, body TEXT,
  expiry_date DATE, days_until_expiry INT,
  deep_link TEXT, channels_sent JSONB,
  read_at TIMESTAMPTZ, created_at TIMESTAMPTZ
)

notification_log (
  id UUID PK, notification_id UUID FK, channel TEXT,
  status TEXT, provider_message_id TEXT, error TEXT, created_at TIMESTAMPTZ
)

notification_preferences (
  operator_id UUID PK, email_enabled BOOLEAN DEFAULT true,
  sms_enabled BOOLEAN DEFAULT false,
  thresholds JSONB DEFAULT '{"T30":true,"T14":true,"T7":true,"EXPIRED":true}',
  updated_at TIMESTAMPTZ
)

document_access_log (
  id UUID PK, document_id UUID, entity_type TEXT, operator_id UUID,
  accessed_by UUID, access_type TEXT, created_at TIMESTAMPTZ
)
```

Indexes: expiry indexes on all three doc tables (`is_current=true`), review queue index, dedup unique index on `notifications(document_id, threshold_key)`, unread index, trip visibility index.

### 4.5 Storage paths

```
operators/{operatorId}/inbox/{batchId}/{filename}
vehicles/{operatorId}/{vehicleId}/{docType}/{uuid}.{ext}
drivers/{operatorId}/{driverId}/{docType}/{uuid}.{ext}
```
Operator onboarding docs stay where they currently live (Phase 0); new operator renewal uploads follow the same inbox→final pattern.

### 4.6 Data reset

Reversible script `docs/DATA_RESET.md`: truncate `vehicles`, `drivers`, tied `trips`/`schedules` (confirm scope in open questions). Run after Phase 2 schema, before Phase 9 testing.

---

## 5. Entry Points — All Feed One Pipeline

| Entry | Endpoint | Notes |
|---|---|---|
| Bulk CSV vehicles | `POST /api/fleet-imports` (`entity_type=vehicle`) | preview → confirm → PENDING_DOCS rows |
| Bulk CSV drivers | `POST /api/fleet-imports` (`entity_type=driver`) | same |
| Bulk folder docs | `POST /api/fleet-uploads` + `/presign` + `/complete` + `/status` | `entity_type` chosen; batch |
| Individual doc | `POST /api/{vehicles|drivers|operators}/{id}/documents` | single-file batch behind the scenes |
| Renewal deep link | same individual endpoint, query params pre-fill entity + doc_type | from notification deep link |

All create `fleet_upload_batches` + `fleet_upload_files` and enqueue Stage A. No separate pipeline code path.

---

## 6. Pipeline Stages (identical for vehicles and drivers; operator docs use same stages)

```
Stage A: Categorize
  filename heuristics → OCR first page → keyword/embedding classifier → small LLM → vision
  doc_type + confidence; <0.80 → unknown → admin categorization queue
  never combined with extraction

Stage B: Extract
  page check FIRST: PDF page_count > 2 → NEEDS_REVIEW, reason=page_limit_exceeded,
    skip Azure call, admin queue
  else: Azure DI Read (F0) → fields + confidence
  persist fields to DB BEFORE deletion
  immediately call Delete Analyze Result; log provider_result_deleted_at
  retry cron hourly for jobs with deleted_at IS NULL older than 1h
  retry with backoff; max attempts → FAILED → admin queue

Stage C: Match & score
  vehicle: plate primary, chassis fallback/cross-check, engine cross-check
  driver: licence/national_id primary, full_name cross-check
  hard rules: unmatched, expired, wrong operator, duplicate current doc_number
    (unless renewal with later expiry), plate mismatch when plate+chassis readable
  soft rules: chassis-only mismatch, name mismatch, date logic fail, low confidence
  ≥0.90 + rules pass → auto_approved
  0.70–0.89 or soft fail → needs_review
  <0.70 or hard fail → rejected

Stage D: Link & store (per-document, independent)
  auto_approved only:
    insert vehicle_documents/driver_documents row
    renewal: new row is_current=false until approved; old stays is_current=true
    flip is_current on approval, set previous_document_id
    move file inbox → final path
    update fleet_upload_files.status=AUTO_APPROVED, final_path
    recompute entity compliance (idempotent)
    log entity_compliance_events
  needs_review/rejected/unmatched:
    file stays in inbox
    document_review_items row (or derived queue entry)
    operator notified
```

---

## 7. Freeze & Review Routing

- **Per-document independence:** `auto_approved` docs store/link/move immediately; never blocked by a sibling `needs_review`.
- **Entity freeze is atomic:** entity eligible only when all required docs approved + unexpired. Freeze derived from compliance status, not a stored flag.
- **Renewal flip-on-approval:** pending renewal does not deactivate the current doc; `is_current` flips only on approval.
- **Admin queue:** unified, tabs Vehicles / Drivers / Operator / Uncategorized / Unmatched. Each item shows entity document matrix + freeze state + rule failures + page count + deletion status. Actions: approve / reject / request re-upload / recategorize (uncategorized) / manual link (unmatched).
- **Unmatched docs** route to admin; never auto-linked or auto-rejected.
- **Freeze does not cancel in-progress trips**; existing bookings not auto-cancelled.
- **Operator freeze cascades** via outer eligibility gate (no mutation of per-entity compliance).
- **Passenger search** excludes trips of frozen entities (flag-gated extension of existing query).

---

## 8. Expiry Notification System

**Cron:** daily 06:00 `Africa/Lusaka` (config `FLEET_TIMEZONE`). Days-until computed in CAT.

**Thresholds (configurable):** T30, T14, T7, EXPIRED.

**Domains:** vehicle docs, driver docs, operator docs.

**Behavior:**
- Group by `(entity_type, entity_id)` — one notification listing all expiring docs on that entity.
- Dedup per `(document_id, threshold_key)` via unique index.
- Renewal-in-review does not suppress warnings for the current doc.
- EXPIRED → set `NON_COMPLIANT` on vehicle/driver/operator; freeze; notify.
- Operator expiry → operator `NON_COMPLIANT` → cascade freeze; admin notified.
- Channels at launch: **in-app + email** (Azure Communication Services Email or SendGrid free tier). SMS/push stubbed behind dispatcher.
- Deep links pre-fill entity + doc_type and route to single-entity upload flow.
- Dry-run mode before first real run.
- Idempotent re-runs.

**Operator-side visibility:** notification bell, entity badges, detail-page expiry status + renewal CTA, dashboard summary.
**Admin-side:** "Expiring soon" filter across operators; operator-expiry alerts in admin view.

---

## 9. AI Layer (Azure student plan, cost-first)

| Component | Implementation | Cost |
|---|---|---|
| Page-count gate | local PDF lib | free |
| OCR + prebuilt extraction | Azure DI Read (F0: ≤2 pages, ≤4 MB) | free tier |
| Categorize | filename heuristics + OCR-text classifier | free (local) |
| Field extraction fallback | regex/layout rules; local small LLM | free (local) |
| Validate | rule-based; optional local LLM second pass | free (local) |
| Delete result | Azure `Delete Analyze Result` + retry cron | free |
| Fallback OCR | PaddleOCR local | free |

**Adapters:** `OcrProvider`, `Classifier`, `Extractor`, `Validator`, `NotificationDispatcher`. Pipeline imports only interfaces.

**Cost/accuracy logging** per job; dashboard query for auto-approve rate, page-limit count, needs_review reasons, cost per doc_type.

---

## 10. Scalability Path

| Layer | Now | Scale-up trigger → action |
|---|---|---|
| OCR | Azure DI F0 + PaddleOCR fallback | accuracy < target or F0 limits hit → S0 (credit/pay) or self-hosted GPU PaddleOCR |
| Categorize/Extract | local heuristics + small LLM | latency/cost bottleneck → managed provider or GPU |
| Queue | single worker | queue depth > N / wait > X min → more workers; separate queues per stage |
| DB | single Postgres | high CPU/IO on status queries → read replica; partition jobs table by month |
| Storage | one private bucket | growth → lifecycle rules (inbox cleanup, archive tier) |
| API | single instance | stateless endpoints already; add instances behind LB; SSE for batch status |
| Observability | `document_processing_jobs` logs | add dashboard; data drives graduation decisions |

**Day-one musts for scale:** adapters, config-driven thresholds/caps, stateless APIs, cost+provider+deletion logging, tenant+entity ids in paths, tenant-scope helper, reversible migrations, `docs/SCALABILITY.md`.

---

## 11. Phases

| Phase | What | Gate |
|---|---|---|
| 0 | Analyze existing FMS + passenger search query + booking write paths | Analysis reviewed |
| 1 | Infra: storage paths, queue/worker, feature flag, **provider adapters**, Azure DI F0 client, deletion cron stub, notification dispatcher interface, regression checklist | Checklist green; adapters stubbed |
| 2 | DB migrations (all tables + columns + indexes), data reset script | Reversible; regression green |
| 3 | CSV import: vehicle (extended) + driver, preview/validation, PENDING_DOCS creation | Flag off = current; flag on = pending, not dispatchable |
| 4 | Upload APIs: bulk folder + individual (vehicle/driver/operator), page-count gate | >2-page → needs_review; 5+ mixed files OK |
| 5 | Pipeline A→D with Azure DI + deletion-after-extract + local fallback + per-doc independence + renewal flip-on-approval | Fixture accuracy ≥90% key fields; deletion logged; page-limit path works; 4-good-1-review scenario passes |
| 6 | State machines + gating (vehicle/driver/operator) + expiry cron (06:00 CAT) + notification dispatch (in-app + email) + passenger search extension (flag-gated) | Flag off = current; flag on = COMPLIANT/ACTIVE/frozen rules; passenger search hides frozen; in-progress trips unaffected |
| 7 | Unified admin review queue + categorization/unmatched tabs + entity matrix + access log + expiring-soon filter | Admin resolves all review types end-to-end |
| 8 | Frontend: compliance badges, bulk folder upload, individual upload, batch status, driver flows, notification bell, expiry badges, renewal CTA pre-fill, preferences | Operator completes flow end-to-end; email deep links work |
| 9 | Fixtures (watermarked test docs incl. >2-page PDFs, expiry-boundary docs), unit/integration/e2e, regression, pilot, rollback | All green |

Each phase ends with §3.5.

---

## 12. Non-Negotiable Rules for the Agent

1. Phase 0 first; analysis reviewed before code.
2. FMS only; booking/ticketing write paths untouched; passenger search read path extended flag-gated.
3. Stable after every phase — run §3.5.
4. `FMS_DOCS_AI_ENABLED` gates all new behavior.
5. Operational status untouched; compliance/status columns separate.
6. Extend eligibility and passenger-search queries; don't replace.
7. Tenant isolation on every query via shared helper.
8. Operator docs separate tables; linked via `operator_id` + storage path; same pipeline stages.
9. >2-page PDF → needs_review before any Azure call.
10. Delete Azure result immediately after retrieval; retry cron for failures.
11. Never auto-approve on low confidence, hard-rule fail, or page-limit overflow.
12. Per-document independence; per-entity atomic freeze.
13. Freeze derived, not stored; log transitions in `entity_compliance_events`.
14. Renewal flip-on-approval; pending renewal doesn't deactivate current doc.
15. Files move from inbox only after approval.
16. Version, don't overwrite.
17. Provider adapters only; no direct provider imports in pipeline.
18. Cost + provider + deletion timestamp logged per job.
19. Access log for every document view/download.
20. Expiry notifications derived from `expiry_date`; cron idempotent + deduped per `(document_id, threshold_key)`.
21. Thresholds config-driven (T30/T14/T7/EXPIRED).
22. Renewal-in-review doesn't suppress current-doc expiry warnings.
23. Group notifications per entity.
24. Expiry freezes vehicle, driver, and operator; operator freeze cascades via outer gate.
25. Passenger search excludes frozen entities' trips; existing bookings not auto-cancelled.
26. Channels at launch: in-app + email; dispatcher interface for future channels.
27. Single timezone `Africa/Lusaka`, configurable; days-until in CAT.
28. Renewal deep links pre-fill entity + doc_type.
29. Admin queue shows entity document matrix + freeze state + blast radius.
30. Unmatched docs route to admin.
31. Migrations reversible; data reset documented.
32. If a change risks booking/ticketing write paths, stop and report.

---

## 13. Open Questions (remaining)

1. **Driver CSV** — confirm `licence_classes`, `date_of_birth` additions.
2. **`road_service_licence` vs `vehicle_registration_road_tax`** — two separate docs or one combined?
3. **Data reset scope** — vehicles + drivers + tied trips/schedules? (Recommend all fleet entities.)
4. **Student VM specs** (CPU/RAM) for local fallback LLM sizing.
5. **Chassis/engine presence** on actual Zambian vehicle doc types (to finalize extractor schemas).
6. **Admin-triggered trip cancellation** for frozen entities at launch, or hide + notify only? (Recommend hide + notify at launch; cancellation action later.)
7. **Email provider** — Azure Communication Services Email vs SendGrid free tier (recommend ACS since already on Azure).
8. **Exact operator document list** from current onboarding flow (confirm in Phase 0).
9. **Operator doc storage path** — keep existing path or migrate to new inbox/final pattern for renewals only? (Recommend new pattern for renewals; existing docs untouched.)

---

## 14. Deliverables

- `docs/EXISTING_SYSTEM_ANALYSIS.md`
- `docs/ARCHITECTURE.md`
- `docs/DB_SCHEMA.md` + reversible migrations + `docs/DATA_RESET.md`
- `docs/API_CONTRACT.md`
- `docs/AI_SCHEMAS.md` + `config/ai-schemas/**`
- `docs/STATE_MACHINE.md` (vehicle + driver + operator)
- `docs/AI_COST_PLAN.md`
- `docs/SCALABILITY.md`
- `docs/NOTIFICATIONS.md` (thresholds, templates, channels, dedup, deep links)
- `docs/TEST_PLAN.md` + `tests/fixtures/documents/**` (watermarked test docs incl. >2-page PDFs and expiry-boundary fixtures)
- `docs/ROLLBACK.md`
- Regression checklist script/runbook

**Next step:** start Phase 0 and answer the open questions. Once the analysis is reviewed, proceed to Phase 1.