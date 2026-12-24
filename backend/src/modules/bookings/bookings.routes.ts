import { Hono } from "hono";
import { getRequiredAuth, requireAuth, type AppVariables } from "../../middleware/auth.js";
import {
  bookingIdParamSchema,
  createBookingSchema,
  myTripsQuerySchema,
  rateBookingSchema,
  ticketCodeParamSchema,
} from "./bookings.schemas.js";
import {
  bookItinerary,
  cancelMyBooking,
  getMyTrips,
  getTicketDetails,
  rateBooking,
} from "./bookings.service.js";

export const bookingsRoutes = new Hono<{ Variables: AppVariables }>();
export const ticketsRoutes = new Hono<{ Variables: AppVariables }>();

bookingsRoutes.use("*", requireAuth);
ticketsRoutes.use("*", requireAuth);

bookingsRoutes.post("/", async (c) => {
  const auth = getRequiredAuth(c);
  const body = createBookingSchema.parse(await c.req.json());
  if ("outbound" in body) {
    const res = await bookItinerary(auth.userId, body);
    return c.json(res, 201);
  }
  const res = await bookItinerary(auth.userId, { outbound: body });
  return c.json(res, 201);
});

bookingsRoutes.get("/my-trips", async (c) => {
  const auth = getRequiredAuth(c);
  const { page } = myTripsQuerySchema.parse({ page: c.req.query("page") ?? 0 });
  const trips = await getMyTrips(auth.userId, page);
  return c.json({ bookings: trips }, 200);
});

bookingsRoutes.post("/:id/rate", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = bookingIdParamSchema.parse({ id: c.req.param("id") });
  const body = rateBookingSchema.parse(await c.req.json());
  const res = await rateBooking(auth.userId, id, body);
  return c.json(res, 200);
});

bookingsRoutes.post("/:id/cancel", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = bookingIdParamSchema.parse({ id: c.req.param("id") });
  const res = await cancelMyBooking(auth.userId, id);
  return c.json(res, 200);
});

ticketsRoutes.get("/:code", async (c) => {
  const auth = getRequiredAuth(c);
  const { code } = ticketCodeParamSchema.parse({ code: c.req.param("code") });
  const ticket = await getTicketDetails(auth.userId, code);
  return c.json({ ticket }, 200);
});
