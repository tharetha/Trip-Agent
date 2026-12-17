import { Hono } from "hono";
import { getRequiredAuth, requireAuth, type AppVariables } from "../../middleware/auth.js";
import {
  advanceStopBodySchema,
  advanceStopParamSchema,
  manifestQuerySchema,
  syncOfflineScansSchema,
  tripIdParamSchema,
  verifyTicketSchema,
} from "./verification.schemas.js";
import {
  advanceTripStop,
  getAssignedTripsForStaff,
  getOfflineTripManifest,
  getRoutePassengerManifest,
  syncOfflineScans,
  verifyPassengerTicket,
} from "./verification.service.js";

export const verificationRoutes = new Hono<{ Variables: AppVariables }>();

verificationRoutes.use("*", requireAuth);

verificationRoutes.get("/trips", async (c) => {
  const auth = getRequiredAuth(c);
  const trips = await getAssignedTripsForStaff(auth.userId);
  return c.json({ trips }, 200);
});

verificationRoutes.get("/trips/:id/manifest", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = tripIdParamSchema.parse({ id: c.req.param("id") });
  const manifest = await getOfflineTripManifest(auth.userId, id);
  return c.json(manifest, 200);
});

verificationRoutes.get("/trips/:id/manifest-live", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = tripIdParamSchema.parse({ id: c.req.param("id") });
  const { stopSequence } = manifestQuerySchema.parse({
    stopSequence: c.req.query("stopSequence") || undefined,
  });
  const manifest = await getRoutePassengerManifest(auth.userId, id, stopSequence);
  return c.json(manifest, 200);
});

verificationRoutes.post("/trips/:id/stops/:seq/advance", async (c) => {
  const auth = getRequiredAuth(c);
  const { id, seq } = advanceStopParamSchema.parse({
    id: c.req.param("id"),
    seq: c.req.param("seq"),
  });
  const { event } = advanceStopBodySchema.parse(await c.req.json());
  const result = await advanceTripStop(auth.userId, id, seq, event);
  return c.json(result, 200);
});

verificationRoutes.post("/ticket", async (c) => {
  const auth = getRequiredAuth(c);
  const body = verifyTicketSchema.parse(await c.req.json());
  const result = await verifyPassengerTicket(auth.userId, body);
  return c.json(result, 200);
});

verificationRoutes.post("/sync", async (c) => {
  const auth = getRequiredAuth(c);
  const { scans } = syncOfflineScansSchema.parse(await c.req.json());
  const results = await syncOfflineScans(auth.userId, scans);
  return c.json({ results }, 200);
});
