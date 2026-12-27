import { Hono } from "hono";
import { z } from "zod";
import { getRequiredAuth, requireAuth, type AppVariables } from "../../middleware/auth.js";
import {
  adminIdParamSchema,
  approveOperatorSchema,
  createDiscrepancySchema,
  createPromoSchema,
  reviewOperatorDocSchema,
  systemMaintenanceSchema,
  updateAdminRecordSchema,
  updateDiscrepancySchema,
  updatePromoSchema,
} from "./admin.schemas.js";
import {
  createDiscrepancy,
  createPromo,
  getAdminMe,
  getAdminOverview,
  getAdminSystemStatus,
  listAdminDiscrepancies,
  listInquiries,
  listOperators,
  listPromos,
  listTravelBookings,
  getOperatorDocumentBinary,
  reviewOperatorDocument,
  runAdminMaintenance,
  setOperatorApproved,
  updateDiscrepancy,
  updateInquiry,
  updatePromo,
  updateTravelBooking,
} from "./admin.service.js";

const paginationSchema = z.object({
  page: z.coerce.number().int().min(0).max(1000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const adminRoutes = new Hono<{ Variables: AppVariables }>();

adminRoutes.use("*", requireAuth);

adminRoutes.get("/me", async (c) => {
  const auth = getRequiredAuth(c);
  const data = await getAdminMe(auth.userId, auth.email ?? auth.phone ?? "");
  return c.json(data, 200);
});

adminRoutes.get("/operators", async (c) => {
  const auth = getRequiredAuth(c);
  const { page, limit } = paginationSchema.parse({
    page: c.req.query("page") ?? 0,
    limit: c.req.query("limit") ?? 50,
  });
  const operators = await listOperators(auth.userId, page, limit);
  return c.json({ operators }, 200);
});

adminRoutes.patch("/operators/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = adminIdParamSchema.parse({ id: c.req.param("id") });
  const { approved } = approveOperatorSchema.parse(await c.req.json());
  const updated = await setOperatorApproved(auth.userId, id, approved);
  return c.json(updated, 200);
});

adminRoutes.get("/operators/:id/documents/:docId", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = adminIdParamSchema.parse({ id: c.req.param("id") });
  const { id: docId } = adminIdParamSchema.parse({ id: c.req.param("docId") });
  const doc = await getOperatorDocumentBinary(auth.userId, id, docId);
  const bytes = Buffer.from(doc.file_base64, "base64");
  const safeName = doc.file_name.replace(/[^a-zA-Z0-9._-]/g, "_");
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${safeName}"`,
      "Cache-Control": "no-store",
    },
  });
});

adminRoutes.patch("/operators/:id/documents/:docId", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = adminIdParamSchema.parse({ id: c.req.param("id") });
  const { id: docId } = adminIdParamSchema.parse({ id: c.req.param("docId") });
  const body = reviewOperatorDocSchema.parse(await c.req.json());
  const updated = await reviewOperatorDocument(auth.userId, id, docId, body);
  return c.json(updated, 200);
});

adminRoutes.get("/bookings", async (c) => {
  const auth = getRequiredAuth(c);
  const { page, limit } = paginationSchema.parse({
    page: c.req.query("page") ?? 0,
    limit: c.req.query("limit") ?? 50,
  });
  const bookings = await listTravelBookings(auth.userId, page, limit);
  return c.json({ bookings }, 200);
});

adminRoutes.patch("/bookings/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = adminIdParamSchema.parse({ id: c.req.param("id") });
  const body = updateAdminRecordSchema.parse(await c.req.json());
  const updated = await updateTravelBooking(auth.userId, id, body);
  return c.json(updated, 200);
});

adminRoutes.get("/inquiries", async (c) => {
  const auth = getRequiredAuth(c);
  const { page, limit } = paginationSchema.parse({
    page: c.req.query("page") ?? 0,
    limit: c.req.query("limit") ?? 50,
  });
  const inquiries = await listInquiries(auth.userId, page, limit);
  return c.json({ inquiries }, 200);
});

adminRoutes.patch("/inquiries/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = adminIdParamSchema.parse({ id: c.req.param("id") });
  const body = updateAdminRecordSchema.parse(await c.req.json());
  const updated = await updateInquiry(auth.userId, id, body);
  return c.json(updated, 200);
});

adminRoutes.get("/overview", async (c) => {
  const auth = getRequiredAuth(c);
  const data = await getAdminOverview(auth.userId);
  return c.json(data, 200);
});

adminRoutes.get("/discrepancies", async (c) => {
  const auth = getRequiredAuth(c);
  const data = await listAdminDiscrepancies(auth.userId);
  return c.json(data, 200);
});

adminRoutes.post("/discrepancies", async (c) => {
  const auth = getRequiredAuth(c);
  const body = createDiscrepancySchema.parse(await c.req.json());
  const created = await createDiscrepancy(auth.userId, body);
  return c.json(created, 201);
});

adminRoutes.patch("/discrepancies/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = adminIdParamSchema.parse({ id: c.req.param("id") });
  const body = updateDiscrepancySchema.parse(await c.req.json());
  const updated = await updateDiscrepancy(auth.userId, id, body);
  return c.json(updated, 200);
});

adminRoutes.get("/promos", async (c) => {
  const auth = getRequiredAuth(c);
  const promos = await listPromos(auth.userId);
  return c.json({ promos }, 200);
});

adminRoutes.post("/promos", async (c) => {
  const auth = getRequiredAuth(c);
  const body = createPromoSchema.parse(await c.req.json());
  const created = await createPromo(auth.userId, body);
  return c.json(created, 201);
});

adminRoutes.patch("/promos/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = adminIdParamSchema.parse({ id: c.req.param("id") });
  const { active } = updatePromoSchema.parse(await c.req.json());
  const updated = await updatePromo(auth.userId, id, active);
  return c.json(updated, 200);
});

adminRoutes.get("/system", async (c) => {
  const auth = getRequiredAuth(c);
  const data = await getAdminSystemStatus(auth.userId);
  return c.json(data, 200);
});

adminRoutes.post("/system/maintenance", async (c) => {
  const auth = getRequiredAuth(c);
  const { action } = systemMaintenanceSchema.parse(await c.req.json());
  const data = await runAdminMaintenance(auth.userId, action);
  return c.json(data, 200);
});
