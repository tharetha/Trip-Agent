# Trip Agent — Service-Oriented Architecture

Trip Agent is Zambia's intercity bus ticketing, seat selection, digital QR boarding, and operator management platform, organized into decoupled services ready for containerized deployment on an Azure VPS with Nginx and standalone PostgreSQL.

## Repository Structure

```text
TripAgent/
├── backend/                  # Core API engine (Hono + TypeScript + PostgreSQL)
│   ├── db/
│   │   ├── migrations/       # Standalone PostgreSQL schema, RLS, triggers, RPCs & indexes
│   │   ├── tests/            # Database-level security & concurrency readiness SQL tests
│   │   └── migrate.ts        # Idempotent SQL migration runner
│   ├── src/
│   │   ├── config/           # Validated environment config
│   │   ├── db/               # Connection pool + RLS/JWT transaction context wrapper
│   │   ├── middleware/       # JWT auth, Postgres/app error mapper, request logger
│   │   ├── modules/          # Domain services, Zod schemas, and HTTP route handlers
│   │   │   ├── auth/         # Registration, scrypt login, refresh-token rotation, logout
│   │   │   ├── trips/        # Public trip search, trip detail + stops + live seat map
│   │   │   ├── bookings/     # Atomic seat booking, My Trips history, private ticket details
│   │   │   ├── operators/    # Operator registration, dashboard, atomic trip+stops, GPS, payments
│   │   │   ├── verification/ # Staff QR token verification & single-use boarding
│   │   │   ├── admin/        # Staff/owner dashboard (operators, travel requests, inquiries)
│   │   │   ├── inquiries/    # Public contact inquiries
│   │   │   └── health/       # DB-backed healthcheck endpoint
│   │   ├── app.ts            # Hono application factory
│   │   └── server.ts         # Node HTTP server with graceful shutdown
│   └── Dockerfile
├── web/                      # Frontend React + Vite + TanStack Router + Tailwind SPA (traveller + owner/dispatcher/admin portals)
│   ├── src/
│   │   ├── routes/           # File-based routes (public & _authenticated)
│   │   └── main.tsx
│   ├── nginx.conf            # Production SPA serving + /api/ reverse proxy
│   └── Dockerfile
├── mobile-user/              # Standalone Capacitor Traveller Mobile App (zm.tripagent.traveller)
│   ├── capacitor.config.ts   # Android / iOS native app bundle config
│   ├── src/                  # Guest browse, search, round-trip seat booking, offline QR & live GPS tracking
│   ├── nginx.conf / Dockerfile
├── mobile-crew/              # Standalone Capacitor Crew Mobile App (zm.tripagent.crew)
│   ├── capacitor.config.ts   # Android / iOS native app bundle config
│   ├── src/                  # Driver trip start/GPS telemetry, passenger follow-ups, Conductor QR scan (with fallback)
│   ├── nginx.conf / Dockerfile
├── shared/                   # Shared React UI components, hooks, offline IndexedDB store & typed services
│   └── src/
├── infra/
│   └── nginx/azure-vps.conf  # Optional host-level Nginx template for TLS termination
├── compose.yaml              # Multi-container stack: postgres, redis, migrate, backend, web, mobile-user, mobile-crew
└── .env.example
```

## Key Architectural Guarantees

- **Standalone PostgreSQL + Defense-in-Depth**: All original RLS policies, triggers (`guard_payment_confirmation`, `sync_customer_ticket_events`, `protect_booking_inventory`, `protect_issued_ticket_identity`, `release_cancelled_seats`), and transactional SQL functions (`book_seats`, `verify_passenger_ticket`, `get_ticket`, `search_trips`, `register_operator`, `update_trip_gps`) are preserved in `backend/db/migrations/` using `auth.uid()` / `auth.role()` compatibility.
- **Explicit Admin Provisioning**: Public registration never self-promotes to `admin`. Provision an initial platform administrator via `npm run seed:admin`.
- **Two Standalone Native Apps Sharing One React Codebase (`@shared/*`)**: `mobile-user` (`zm.tripagent.traveller`) and `mobile-crew` (`zm.tripagent.crew`) reuse UI components, ticket rendering, seat selection, and offline Ed25519 QR verification from `shared/` while keeping browser refresh tokens strictly `HttpOnly` and native Capacitor refresh tokens in native `Preferences`.
- **Redis Cache**: `redis:7-alpine` caches public trip searches and anonymous trip details with immediate write-through invalidation on seat bookings, cancellations, trip edits, and operator approvals, failing open to PostgreSQL if unavailable.
- **Efficiency Improvements**:
  - Trip detail & seat map consolidated from 4 client calls into 1 `GET /api/v1/trips/:id` transaction.
  - Ticket details, QR tokens, GPS state, and activity log consolidated from 3 sequential calls into 1 `GET /api/v1/tickets/:code` call.
  - Operator trip + stops creation wrapped in a single atomic DB transaction.
  - `search_trips` optimized with CTE aggregation and partial/composite indexes.

## Local Development

1. Start PostgreSQL and copy `.env.example` to `.env`:
   ```sh
   cp .env.example .env
   ```
2. Install dependencies & run database migrations:
   ```sh
   npm install
   npm run migrate
   ```
3. Start backend and frontends in separate terminals:
   ```sh
   npm run dev:backend
   npm run dev:web
   npm run dev:mobile-user
   npm run dev:mobile-crew
   ```

## Mobile Apps (Android Studio AVD, Google Play & Apple App Store)

Both `mobile-user` (`zm.tripagent.traveller`) and `mobile-crew` (`zm.tripagent.crew`) are Capacitor 7 projects wrapping our React + Tailwind UI and `@shared/*` codebase.

1. Ensure backend containers are running (`docker compose up -d --build`) so `http://127.0.0.1:4000/api/v1/health` responds (reachable inside Android Emulator as `http://10.0.2.2:4000/api/v1`).
2. **Traveller App on Android Studio AVD:**
   ```sh
   cd mobile-user
   npm install
   npm run build:avd      # Sets VITE_API_BASE_URL=http://10.0.2.2:4000/api/v1
   npx cap sync android   # Generates/updates mobile-user/android
   npx cap open android   # Opens in Android Studio; click Run on Pixel AVD
   ```
3. **Driver & Conductor Crew App on Android Studio AVD:**
   ```sh
   cd mobile-crew
   npm install
   npm run build:avd
   npx cap sync android
   npx cap open android
   ```
   - Use **Extended Controls -> Location** in Android Studio AVD while a driver trip is active to stream GPS coordinates, speed, and heading to dispatchers and passengers.
4. **Google Play / App Store Production Builds:**
   - Set `VITE_API_BASE_URL=https://api.yourdomain.com/api/v1` (or your HTTPS domain) when running `npm run build` before `npx cap sync android` or `npx cap sync ios`.
   - For Google Play: open `android/` in Android Studio -> **Build -> Generate Signed App Bundle / APK** (`./gradlew bundleRelease`).
   - For iOS App Store: on macOS with Xcode installed, run `npx cap add ios && npx cap sync ios && npx cap open ios` and archive via Xcode.

## Container Deployment (Azure VPS)

1. Configure `.env` from `.env.example` with strong `POSTGRES_PASSWORD` and `JWT_SECRET` (32+ chars) and set `CORS_ORIGIN` to your public origin.
2. Build and start the stack (`web` on `:8080`, `mobile-user` web preview on `:8081`, `mobile-crew` web preview on `:8082`, `backend` on `:4000`):
   ```sh
   docker compose up -d --build
   ```
3. Run the database readiness test inside Postgres (rolls back automatically):
   ```sh
   docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" < backend/db/tests/phase-2-readiness.database.sql
   ```
