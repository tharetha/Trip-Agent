import { Hono } from "hono";
import { optionalAuth, type AppVariables } from "../../middleware/auth.js";
import {
  searchTripsQuerySchema,
  segmentQuoteQuerySchema,
  tripIdParamSchema,
} from "./trips.schemas.js";
import { getSegmentQuote, getTripDetails, searchTrips } from "./trips.service.js";

export const tripsRoutes = new Hono<{ Variables: AppVariables }>();

tripsRoutes.use("*", optionalAuth);

tripsRoutes.get("/search", async (c) => {
  const query = searchTripsQuerySchema.parse({
    from: c.req.query("from") ?? "",
    to: c.req.query("to") ?? "",
    date: c.req.query("date") ?? "",
    page: c.req.query("page") ?? 1,
    limit: c.req.query("limit") ?? 10,
    operatorId: c.req.query("operatorId") || undefined,
  });

  const auth = c.get("auth");
  const result = await searchTrips(
    auth ? { role: "authenticated", userId: auth.userId } : { role: "anon" },
    query,
  );
  return c.json(result, 200);
});

tripsRoutes.get("/:id", async (c) => {
  const { id } = tripIdParamSchema.parse({ id: c.req.param("id") });
  const seg = segmentQuoteQuerySchema.parse({
    pickupSeq: c.req.query("pickupSeq") || undefined,
    dropoffSeq: c.req.query("dropoffSeq") || undefined,
  });
  const auth = c.get("auth");
  const data = await getTripDetails(
    auth ? { role: "authenticated", userId: auth.userId } : { role: "anon" },
    id,
    seg,
  );
  return c.json(data, 200);
});

tripsRoutes.get("/:id/quote", async (c) => {
  const { id } = tripIdParamSchema.parse({ id: c.req.param("id") });
  const seg = segmentQuoteQuerySchema.parse({
    pickupSeq: c.req.query("pickupSeq") || undefined,
    dropoffSeq: c.req.query("dropoffSeq") || undefined,
  });
  const auth = c.get("auth");
  const quote = await getSegmentQuote(
    auth ? { role: "authenticated", userId: auth.userId } : { role: "anon" },
    id,
    seg.pickupSeq,
    seg.dropoffSeq,
  );
  return c.json({ quote }, 200);
});
