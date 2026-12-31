import { Hono } from "hono";
import { cors } from "hono/cors";
import { getEnv } from "./config/env.js";
import type { AppVariables } from "./middleware/auth.js";
import { handleAppError } from "./middleware/error-handler.js";
import { requestLogger } from "./middleware/request-logger.js";
import { adminRoutes } from "./modules/admin/admin.routes.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { bookingsRoutes, ticketsRoutes } from "./modules/bookings/bookings.routes.js";
import { healthRoutes } from "./modules/health/health.routes.js";
import { inquiriesRoutes } from "./modules/inquiries/inquiries.routes.js";
import { mobileRoutes } from "./modules/mobile/mobile.routes.js";
import { operatorsRoutes } from "./modules/operators/operators.routes.js";
import { parcelsRoutes } from "./modules/parcels/parcels.routes.js";
import { tripsRoutes } from "./modules/trips/trips.routes.js";
import { verificationRoutes } from "./modules/verification/verification.routes.js";

export function createApp() {
  const app = new Hono<{ Variables: AppVariables }>();
  const env = getEnv();
  const allowedOrigins = env.CORS_ORIGIN.split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  app.use("*", requestLogger);
  app.use(
    "/api/*",
    cors({
      origin: (origin) => {
        if (!origin) return allowedOrigins[0] ?? "*";
        if (allowedOrigins.includes("*")) return origin;
        return allowedOrigins.includes(origin) ? origin : "";
      },
      allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization", "X-Client-Platform", "X-TripAgent-App"],
      credentials: true,
      maxAge: 86400,
    }),
  );

  const api = new Hono<{ Variables: AppVariables }>();
  api.route("/health", healthRoutes);
  api.route("/auth", authRoutes);
  api.route("/trips", tripsRoutes);
  api.route("/bookings", bookingsRoutes);
  api.route("/tickets", ticketsRoutes);
  api.route("/operator", operatorsRoutes);
  api.route("/parcels", parcelsRoutes);
  api.route("/mobile", mobileRoutes);
  api.route("/verify", verificationRoutes);
  api.route("/admin", adminRoutes);
  api.route("/inquiries", inquiriesRoutes);

  app.route("/api/v1", api);

  app.notFound((c) =>
    c.json({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404),
  );
  app.onError(handleAppError);

  return app;
}
