import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { changePasswordSchema, updateProfileSchema } from "../modules/auth/auth.schemas.js";
import { addStaffSchema, createTripSchema } from "../modules/operators/operators.schemas.js";

describe("backend API route guards", () => {
  beforeAll(() => {
    process.env["DATABASE_URL"] = "postgres://postgres:postgres@localhost:5432/tripagent";
    process.env["JWT_SECRET"] = "test-secret-key-at-least-32-characters-long";
  });

  it("rejects unauthenticated booking creation with 401", async () => {
    const app = createApp();
    const res = await app.request("/api/v1/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(401);
  });

  it("rejects unauthenticated ticket verification with 401", async () => {
    const app = createApp();
    const res = await app.request("/api/v1/verify/ticket", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(401);
  });

  it("rejects invalid trip search date format with 400", async () => {
    const app = createApp();
    const res = await app.request("/api/v1/trips/search?date=not-a-date");
    expect(res.status).toBe(400);
  });

  it("returns 404 JSON for unknown routes", async () => {
    const app = createApp();
    const res = await app.request("/api/v1/nonexistent");
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("ignores body refreshToken for non-native web clients lacking HttpOnly cookie", async () => {
    const app = createApp();
    const res = await app.request("/api/v1/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: "a_very_long_body_token_attempt" }),
    });
    expect(res.status).toBe(401);
  });

  it("rejects native client refresh when neither cookie nor body token is provided", async () => {
    const app = createApp();
    const res = await app.request("/api/v1/auth/refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Client-Platform": "native",
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(401);
  });

  it("allows Capacitor origins and X-Client-Platform preflight headers", async () => {
    const app = createApp();
    const res = await app.request("/api/v1/health", {
      method: "OPTIONS",
      headers: {
        Origin: "capacitor://localhost",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type,Authorization,X-Client-Platform",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");
    expect(res.headers.get("access-control-allow-headers")?.toLowerCase()).toContain(
      "x-client-platform",
    );
  });

  it("rejects operator trip creation schema without a driverUserId", () => {
    const parsed = createTripSchema.safeParse({
      operatorId: "00000000-0000-0000-0000-000000000001",
      origin: "Lusaka",
      destination: "Ndola",
      departAt: "2026-12-14T06:45:00+02:00",
      etaAt: "2026-12-14T13:00:00+02:00",
      price: 250,
      seatsTotal: 48,
      busType: "Standard",
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts permanent weekly route scheduleMode with mandatory driverUserId", () => {
    const parsed = createTripSchema.safeParse({
      operatorId: "00000000-0000-0000-0000-000000000001",
      origin: "Lusaka",
      destination: "Ndola",
      departAt: "2026-12-14T06:45:00+02:00",
      etaAt: "2026-12-14T13:00:00+02:00",
      price: 250,
      seatsTotal: 48,
      busType: "Standard",
      busName: "ACT2522",
      distanceKm: 320,
      driverUserId: "00000000-0000-0000-0000-000000000002",
      scheduleMode: "permanent",
      daysOfWeek: [1, 3, 5],
      stops: [],
    });
    expect(parsed.success).toBe(true);
  });

  it("guards admin overview and discrepancies endpoints behind authentication", async () => {
    const app = createApp();
    const [ov, disc, promos] = await Promise.all([
      app.request("/api/v1/admin/overview"),
      app.request("/api/v1/admin/discrepancies"),
      app.request("/api/v1/admin/promos"),
    ]);
    expect(ov.status).toBe(401);
    expect(disc.status).toBe(401);
    expect(promos.status).toBe(401);
  });

  it("allows operator addStaff with phone-only or email-only and rejects missing contact", () => {
    expect(
      addStaffSchema.safeParse({ fullName: "John Banda", phone: "0766738617", role: "driver" }).success,
    ).toBe(true);
    expect(
      addStaffSchema.safeParse({ fullName: "Mary Phiri", email: "mary@bus.zm", role: "conductor" }).success,
    ).toBe(true);
    expect(addStaffSchema.safeParse({ fullName: "No Contact", role: "driver" }).success).toBe(false);
  });

  it("validates profile update and password change payloads and guards endpoints", async () => {
    expect(updateProfileSchema.safeParse({ fullName: "Thabo Sim", phone: "0971234567" }).success).toBe(
      true,
    );
    expect(changePasswordSchema.safeParse({ currentPassword: "12345", newPassword: "newpassword123" }).success).toBe(
      true,
    );
    expect(changePasswordSchema.safeParse({ newPassword: "short" }).success).toBe(false);

    const app = createApp();
    const [profRes, pwRes] = await Promise.all([
      app.request("/api/v1/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: "Test" }),
      }),
      app.request("/api/v1/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: "newpassword123" }),
      }),
    ]);
    expect(profRes.status).toBe(401);
    expect(pwRes.status).toBe(401);
  });
});
