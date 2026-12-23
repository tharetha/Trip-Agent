import { Hono } from "hono";
import { getRequiredAuth, requireAuth, type AppVariables } from "../../middleware/auth.js";
import {
  driverTripIdParamSchema,
  emergencyBreakdownSchema,
  emergencyMessageSchema,
  fmsSyncSchema,
  fmsTransitionSchema,
  telemetrySchema,
  tripStateSchema,
} from "./mobile.schemas.js";
import {
  getDriverTrips,
  pushDriverTelemetry,
  reportCrewEmergencyBreakdown,
  runCrewFmsTransition,
  sendCrewEmergencyMessage,
  setDriverTripState,
  syncCrewFmsQueue,
} from "./mobile.service.js";

export const mobileRoutes = new Hono<{ Variables: AppVariables }>();

mobileRoutes.use("*", requireAuth);

mobileRoutes.get("/driver/trips", async (c) => {
  const auth = getRequiredAuth(c);
  const trips = await getDriverTrips(auth.userId);
  return c.json({ trips }, 200);
});

mobileRoutes.post("/driver/trips/:id/state", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = driverTripIdParamSchema.parse({ id: c.req.param("id") });
  const { action } = tripStateSchema.parse(await c.req.json());
  const res = await setDriverTripState(auth.userId, id, action);
  return c.json(res, 200);
});

mobileRoutes.post("/driver/trips/:id/fms-transition", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = driverTripIdParamSchema.parse({ id: c.req.param("id") });
  const body = fmsTransitionSchema.parse(await c.req.json());
  const res = await runCrewFmsTransition(auth.userId, { tripId: id, ...body });
  return c.json(res, 200);
});

mobileRoutes.post("/driver/fms-sync", async (c) => {
  const auth = getRequiredAuth(c);
  const { transitions } = fmsSyncSchema.parse(await c.req.json());
  const res = await syncCrewFmsQueue(auth.userId, transitions);
  return c.json(res, 200);
});

mobileRoutes.post("/driver/trips/:id/breakdown", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = driverTripIdParamSchema.parse({ id: c.req.param("id") });
  const body = emergencyBreakdownSchema.parse(await c.req.json());
  const res = await reportCrewEmergencyBreakdown(auth.userId, id, body);
  return c.json(res, 201);
});

mobileRoutes.post("/driver/trips/:id/emergency", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = driverTripIdParamSchema.parse({ id: c.req.param("id") });
  const body = emergencyMessageSchema.parse(await c.req.json());
  const res = await sendCrewEmergencyMessage(auth.userId, id, body);
  return c.json(res, 201);
});

mobileRoutes.post("/driver/trips/:id/telemetry", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = driverTripIdParamSchema.parse({ id: c.req.param("id") });
  const body = telemetrySchema.parse(await c.req.json());
  const res = await pushDriverTelemetry(auth.userId, id, body);
  return c.json(res, 200);
});
