import { Hono } from "hono";
import { getRequiredAuth, requireAuth, type AppVariables } from "../../middleware/auth.js";
import { UnauthorizedError } from "../../middleware/error-handler.js";
import {
  bindParcelSchema,
  createParcelSchema,
  parcelCodeParamSchema,
  parcelExceptionSchema,
  parcelIdParamSchema,
  parcelListQuerySchema,
  pickupParcelSchema,
  publicOtpRequestSchema,
  publicOtpVerifySchema,
  resolveParcelExceptionSchema,
  updateParcelSchema,
} from "./parcels.schemas.js";
import {
  completeParcelPickupDispatcher,
  confirmParcelArrivalDispatcher,
  createParcelExceptionStaff,
  createParcelStaff,
  getMyNotifications,
  getMyParcels,
  getOperatorParcelFinance,
  getPublicParcelTracking,
  getStaffParcelByCode,
  listStaffParcels,
  markAllNotificationsRead,
  markNotificationRead,
  reportPublicParcelIssue,
  requestPublicParcelOtp,
  resolveParcelExceptionStaff,
  scanLoadParcelCrew,
  updateParcelStaff,
  verifyPublicParcelOtp,
} from "./parcels.service.js";

export const parcelsRoutes = new Hono<{ Variables: AppVariables }>();

function getParcelSessionToken(c: { req: { header: (k: string) => string | undefined } }): string {
  const hdr = c.req.header("X-Parcel-Token") || c.req.header("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!hdr) throw new UnauthorizedError("Parcel verification session token required");
  return hdr.trim();
}

// Public / unregistered recipient web tracking (phone or email OTP)
parcelsRoutes.post("/public/otp-request", async (c) => {
  const body = publicOtpRequestSchema.parse(await c.req.json());
  const res = await requestPublicParcelOtp(body);
  return c.json(res, 200);
});

parcelsRoutes.post("/public/otp-verify", async (c) => {
  const body = publicOtpVerifySchema.parse(await c.req.json());
  const res = await verifyPublicParcelOtp(body);
  return c.json(res, 200);
});

parcelsRoutes.get("/public/:code", async (c) => {
  const { code } = parcelCodeParamSchema.parse({ code: c.req.param("code") });
  const token = getParcelSessionToken(c);
  const res = await getPublicParcelTracking(token, code);
  return c.json(res, 200);
});

parcelsRoutes.post("/public/:code/issue", async (c) => {
  const { code } = parcelCodeParamSchema.parse({ code: c.req.param("code") });
  const token = getParcelSessionToken(c);
  const body = parcelExceptionSchema.parse(await c.req.json());
  const res = await reportPublicParcelIssue(token, code, body);
  return c.json(res, 201);
});

// Authenticated routes (travellers + staff)
parcelsRoutes.use("*", requireAuth);

parcelsRoutes.get("/mine", async (c) => {
  const auth = getRequiredAuth(c);
  const parcels = await getMyParcels(auth.userId);
  return c.json({ parcels }, 200);
});

parcelsRoutes.get("/notifications", async (c) => {
  const auth = getRequiredAuth(c);
  const notifications = await getMyNotifications(auth.userId);
  return c.json({ notifications }, 200);
});

parcelsRoutes.post("/notifications/read-all", async (c) => {
  const auth = getRequiredAuth(c);
  const res = await markAllNotificationsRead(auth.userId);
  return c.json(res, 200);
});

parcelsRoutes.post("/notifications/:id/read", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = parcelIdParamSchema.parse({ id: c.req.param("id") });
  const res = await markNotificationRead(auth.userId, id);
  return c.json(res, 200);
});

parcelsRoutes.get("/finance/summary", async (c) => {
  const auth = getRequiredAuth(c);
  const finance = await getOperatorParcelFinance(auth.userId);
  return c.json(finance, 200);
});

parcelsRoutes.get("/", async (c) => {
  const auth = getRequiredAuth(c);
  const filters = parcelListQuerySchema.parse({
    status: c.req.query("status") || undefined,
    terminal: c.req.query("terminal") || undefined,
    from: c.req.query("from") || undefined,
    to: c.req.query("to") || undefined,
  });
  const parcels = await listStaffParcels(auth.userId, filters);
  return c.json({ parcels }, 200);
});

parcelsRoutes.post("/", async (c) => {
  const auth = getRequiredAuth(c);
  const body = createParcelSchema.parse(await c.req.json());
  const res = await createParcelStaff(auth.userId, body);
  return c.json(res, 201);
});

parcelsRoutes.get("/:code", async (c) => {
  const auth = getRequiredAuth(c);
  const { code } = parcelCodeParamSchema.parse({ code: c.req.param("code") });
  const res = await getStaffParcelByCode(auth.userId, code);
  return c.json(res, 200);
});

parcelsRoutes.patch("/:code", async (c) => {
  const auth = getRequiredAuth(c);
  const { code } = parcelCodeParamSchema.parse({ code: c.req.param("code") });
  const body = updateParcelSchema.parse(await c.req.json());
  const res = await updateParcelStaff(auth.userId, code, body);
  return c.json(res, 200);
});

parcelsRoutes.post("/:code/load", async (c) => {
  const auth = getRequiredAuth(c);
  const { code } = parcelCodeParamSchema.parse({ code: c.req.param("code") });
  const body = bindParcelSchema.parse(await c.req.json().catch(() => ({})));
  const res = await scanLoadParcelCrew(auth.userId, code, body.tripId);
  return c.json(res, 200);
});

parcelsRoutes.post("/:code/confirm-arrival", async (c) => {
  const auth = getRequiredAuth(c);
  const { code } = parcelCodeParamSchema.parse({ code: c.req.param("code") });
  const res = await confirmParcelArrivalDispatcher(auth.userId, code);
  return c.json(res, 200);
});

parcelsRoutes.post("/:code/pickup", async (c) => {
  const auth = getRequiredAuth(c);
  const { code } = parcelCodeParamSchema.parse({ code: c.req.param("code") });
  const body = pickupParcelSchema.parse(await c.req.json());
  const res = await completeParcelPickupDispatcher(auth.userId, code, body);
  return c.json(res, 200);
});

parcelsRoutes.post("/:code/exception", async (c) => {
  const auth = getRequiredAuth(c);
  const { code } = parcelCodeParamSchema.parse({ code: c.req.param("code") });
  const body = parcelExceptionSchema.parse(await c.req.json());
  const res = await createParcelExceptionStaff(auth.userId, code, body);
  return c.json(res, 201);
});

parcelsRoutes.patch("/exceptions/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = parcelIdParamSchema.parse({ id: c.req.param("id") });
  const body = resolveParcelExceptionSchema.parse(await c.req.json());
  const res = await resolveParcelExceptionStaff(auth.userId, id, body);
  return c.json(res, 200);
});
