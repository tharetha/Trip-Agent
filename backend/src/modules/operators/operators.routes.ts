import { Hono } from "hono";
import { getRequiredAuth, requireAuth, type AppVariables } from "../../middleware/auth.js";
import { NotFoundError } from "../../middleware/error-handler.js";
import {
  activateTemplateSchema,
  addStaffSchema,
  boothBookingSchema,
  bulkCommitSchema,
  bulkFileSchema,
  createRouteSchema,
  createTemplateSchema,
  createTripSchema,
  createVehicleSchema,
  dashboardQuerySchema,
  dispatchMessageSchema,
  fmsVehicleUpsertSchema,
  generateTemplateSchema,
  idParamSchema,
  maintenanceCreateSchema,
  maintenanceResolveSchema,
  overrideVehicleStatusSchema,
  publishFareVersionSchema,
  reconciliationQuerySchema,
  operatorLogoSchema,
  operatorDocInputSchema,
  registerOperatorSchema,
  seatBlockSchema,
  seatNoParamSchema,
  staffAvailabilityQuerySchema,
  swapTripBusSchema,
  templateDayParamSchema,
  ticketCodeParamSchema,
  updateOperatorBookingSchema,
  updateStaffSchema,
  updateTemplateDaySchema,
  updateTripGpsSchema,
  updateTripSchema,
  userIdParamSchema,
  vehicleAvailabilityQuerySchema,
  weeklyReportQuerySchema,
} from "./operators.schemas.js";
import {
  acknowledgeAllDispatchMessagesPortal,
  acknowledgeDispatchMessagePortal,
  activateScheduleTemplate,
  addOperatorStaffMember,
  blockTripSeat,
  commitBulkFmsPortal,
  confirmCashBookingPortal,
  createBoothBookingPortal,
  createMaintenanceRecordPortal,
  createOperatorRouteWithFares,
  createOperatorTrip,
  createScheduleTemplate,
  escalateDispatchMessagePortal,
  generateTripsFromTemplate,
  getBookingReceiptPortal,
  getBoothBookingHistoryPortal,
  getFmsVehiclesAvailabilityPortal,
  getFmsVehiclesPortal,
  getOperatorAlertsPortal,
  getOperatorDashboard,
  getOperatorFleet,
  getOperatorProfile,
  getOperatorRoutesList,
  getOperatorVehiclesList,
  getReconciliationLedger,
  getStaffAvailabilityPortal,
  getWeeklyFleetReportPortal,
  listDispatchMessages,
  listMaintenanceRecordsPortal,
  listOperatorStaff,
  listScheduleTemplates,
  lookupBookingByCodePortal,
  overrideFmsVehicleStatusPortal,
  previewBulkFmsPortal,
  publishOperatorRouteFareVersion,
  registerOperator,
  registerOperatorVehicle,
  removeOperatorStaffMember,
  resolveMaintenanceRecordPortal,
  sendDispatchMessage,
  swapTripBusPortal,
  unblockTripSeat,
  updateOperatorBooking,
  updateOperatorStaffMember,
  updateOperatorTrip,
  updateScheduleTemplateDayAssignment,
  updateTripGps,
  upsertFmsVehiclePortal,
  addOwnOperatorDocument,
  deleteOwnOperatorDocument,
  getOperatorComplianceAlerts,
  listOwnOperatorDocuments,
  replaceOwnOperatorDocument,
  updateOwnOperatorLogo,
} from "./operators.service.js";
import {
  advanceStopBodySchema,
  advanceStopParamSchema,
  manifestQuerySchema,
} from "../verification/verification.schemas.js";
import {
  advanceTripStop,
  getRoutePassengerManifest,
} from "../verification/verification.service.js";

export const operatorsRoutes = new Hono<{ Variables: AppVariables }>();

operatorsRoutes.use("*", requireAuth);

operatorsRoutes.get("/me", async (c) => {
  const auth = getRequiredAuth(c);
  const data = await getOperatorProfile(auth.userId);
  return c.json(data, 200);
});

operatorsRoutes.post("/register", async (c) => {
  const auth = getRequiredAuth(c);
  const body = registerOperatorSchema.parse(await c.req.json());
  const id = await registerOperator(auth.userId, body);
  return c.json({ id }, 201);
});

operatorsRoutes.get("/documents", async (c) => {
  const auth = getRequiredAuth(c);
  const documents = await listOwnOperatorDocuments(auth.userId);
  return c.json({ documents }, 200);
});

operatorsRoutes.post("/documents", async (c) => {
  const auth = getRequiredAuth(c);
  const body = operatorDocInputSchema.parse(await c.req.json());
  const res = await addOwnOperatorDocument(auth.userId, body);
  return c.json(res, 201);
});

operatorsRoutes.delete("/documents/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const res = await deleteOwnOperatorDocument(auth.userId, id);
  return c.json(res, 200);
});

operatorsRoutes.patch("/documents/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = operatorDocInputSchema.parse(await c.req.json());
  const res = await replaceOwnOperatorDocument(auth.userId, id, body);
  return c.json(res, 200);
});

operatorsRoutes.get("/compliance/alerts", async (c) => {
  const auth = getRequiredAuth(c);
  const data = await getOperatorComplianceAlerts(auth.userId);
  return c.json(data, 200);
});

operatorsRoutes.patch("/logo", async (c) => {
  const auth = getRequiredAuth(c);
  const { logoDataUrl } = operatorLogoSchema.parse(await c.req.json());
  const res = await updateOwnOperatorLogo(auth.userId, logoDataUrl);
  return c.json(res, 200);
});

operatorsRoutes.get("/dashboard", async (c) => {
  const auth = getRequiredAuth(c);
  const profile = await getOperatorProfile(auth.userId);
  if (!profile.operator) {
    throw new NotFoundError("Operator registration not found");
  }
  const { page, limit } = dashboardQuerySchema.parse({
    page: c.req.query("page") ?? 0,
    limit: c.req.query("limit") ?? 50,
  });
  const dashboard = await getOperatorDashboard(auth.userId, profile.operator.id, page, limit);
  return c.json({ ...dashboard, role: profile.role }, 200);
});

operatorsRoutes.get("/fleet", async (c) => {
  const auth = getRequiredAuth(c);
  const fleet = await getOperatorFleet(auth.userId);
  return c.json({ fleet }, 200);
});

operatorsRoutes.get("/routes", async (c) => {
  const auth = getRequiredAuth(c);
  const routes = await getOperatorRoutesList(auth.userId);
  return c.json({ routes }, 200);
});

operatorsRoutes.post("/routes", async (c) => {
  const auth = getRequiredAuth(c);
  const body = createRouteSchema.parse(await c.req.json());
  const created = await createOperatorRouteWithFares(auth.userId, body);
  return c.json(created, 201);
});

operatorsRoutes.post("/routes/:id/fares", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = publishFareVersionSchema.parse(await c.req.json());
  const created = await publishOperatorRouteFareVersion(auth.userId, id, body);
  return c.json(created, 201);
});

operatorsRoutes.get("/vehicles", async (c) => {
  const auth = getRequiredAuth(c);
  const vehicles = await getOperatorVehiclesList(auth.userId);
  return c.json({ vehicles }, 200);
});

operatorsRoutes.post("/vehicles", async (c) => {
  const auth = getRequiredAuth(c);
  const body = createVehicleSchema.parse(await c.req.json());
  const created = await registerOperatorVehicle(auth.userId, body);
  return c.json(created, 201);
});

operatorsRoutes.get("/trips/:id/manifest", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const { stopSequence } = manifestQuerySchema.parse({
    stopSequence: c.req.query("stopSequence") || undefined,
  });
  const manifest = await getRoutePassengerManifest(auth.userId, id, stopSequence);
  return c.json(manifest, 200);
});

operatorsRoutes.post("/trips/:id/stops/:seq/advance", async (c) => {
  const auth = getRequiredAuth(c);
  const { id, seq } = advanceStopParamSchema.parse({
    id: c.req.param("id"),
    seq: c.req.param("seq"),
  });
  const { event } = advanceStopBodySchema.parse(await c.req.json());
  const result = await advanceTripStop(auth.userId, id, seq, event);
  return c.json(result, 200);
});

operatorsRoutes.post("/trips", async (c) => {
  const auth = getRequiredAuth(c);
  const body = createTripSchema.parse(await c.req.json());
  const created = await createOperatorTrip(auth.userId, body);
  return c.json(created, 201);
});

operatorsRoutes.patch("/trips/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = updateTripSchema.parse(await c.req.json());
  const updated = await updateOperatorTrip(auth.userId, id, body);
  return c.json(updated, 200);
});

operatorsRoutes.post("/trips/:id/gps", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = updateTripGpsSchema.parse(await c.req.json());
  const result = await updateTripGps(auth.userId, id, body);
  return c.json(result, 200);
});

operatorsRoutes.post("/trips/:id/blocks", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = seatBlockSchema.parse(await c.req.json());
  const result = await blockTripSeat(auth.userId, id, body);
  return c.json(result, 201);
});

operatorsRoutes.delete("/trips/:id/blocks/:seatNo", async (c) => {
  const auth = getRequiredAuth(c);
  const { id, seatNo } = seatNoParamSchema.parse({
    id: c.req.param("id"),
    seatNo: c.req.param("seatNo"),
  });
  const result = await unblockTripSeat(auth.userId, id, seatNo);
  return c.json(result, 200);
});

operatorsRoutes.patch("/bookings/:id", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = updateOperatorBookingSchema.parse(await c.req.json());
  const updated = await updateOperatorBooking(auth.userId, id, body);
  return c.json(updated, 200);
});

operatorsRoutes.get("/staff", async (c) => {
  const auth = getRequiredAuth(c);
  const staff = await listOperatorStaff(auth.userId);
  return c.json({ staff }, 200);
});

operatorsRoutes.get("/staff/availability", async (c) => {
  const auth = getRequiredAuth(c);
  const query = staffAvailabilityQuerySchema.parse({
    dayOfWeek: c.req.query("dayOfWeek") || undefined,
    departTimeLocal: c.req.query("departTimeLocal") || undefined,
    durationMinutes: c.req.query("durationMinutes") || undefined,
    departAt: c.req.query("departAt") || undefined,
    etaAt: c.req.query("etaAt") || undefined,
    excludeTripId: c.req.query("excludeTripId") || undefined,
    excludeTemplateId: c.req.query("excludeTemplateId") || undefined,
  });
  const res = await getStaffAvailabilityPortal(auth.userId, query);
  return c.json(res, 200);
});

operatorsRoutes.post("/staff", async (c) => {
  const auth = getRequiredAuth(c);
  const body = addStaffSchema.parse(await c.req.json());
  const result = await addOperatorStaffMember(auth.userId, body);
  return c.json(result, 201);
});

operatorsRoutes.patch("/staff/:userId", async (c) => {
  const auth = getRequiredAuth(c);
  const { userId } = userIdParamSchema.parse({ userId: c.req.param("userId") });
  const body = updateStaffSchema.parse(await c.req.json());
  const result = await updateOperatorStaffMember(auth.userId, userId, body);
  return c.json(result, 200);
});

operatorsRoutes.delete("/staff/:userId", async (c) => {
  const auth = getRequiredAuth(c);
  const { userId } = userIdParamSchema.parse({ userId: c.req.param("userId") });
  const result = await removeOperatorStaffMember(auth.userId, userId);
  return c.json(result, 200);
});

operatorsRoutes.get("/templates", async (c) => {
  const auth = getRequiredAuth(c);
  const templates = await listScheduleTemplates(auth.userId);
  return c.json({ templates }, 200);
});

operatorsRoutes.post("/templates", async (c) => {
  const auth = getRequiredAuth(c);
  const body = createTemplateSchema.parse(await c.req.json());
  const created = await createScheduleTemplate(auth.userId, body);
  return c.json(created, 201);
});

operatorsRoutes.post("/templates/:id/generate", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = generateTemplateSchema.parse(await c.req.json());
  const result = await generateTripsFromTemplate(auth.userId, id, body);
  return c.json(result, 201);
});

operatorsRoutes.patch("/templates/:id/days/:day", async (c) => {
  const auth = getRequiredAuth(c);
  const { id, day } = templateDayParamSchema.parse({
    id: c.req.param("id"),
    day: c.req.param("day"),
  });
  const body = updateTemplateDaySchema.parse(await c.req.json());
  const result = await updateScheduleTemplateDayAssignment(auth.userId, id, day, body);
  return c.json(result, 200);
});

operatorsRoutes.post("/templates/:id/activate", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const { published } = activateTemplateSchema.parse(await c.req.json());
  const result = await activateScheduleTemplate(auth.userId, id, published);
  return c.json(result, 200);
});

operatorsRoutes.get("/fms/vehicles", async (c) => {
  const auth = getRequiredAuth(c);
  const vehicles = await getFmsVehiclesPortal(auth.userId);
  return c.json({ vehicles }, 200);
});

operatorsRoutes.get("/fms/vehicles/availability", async (c) => {
  const auth = getRequiredAuth(c);
  const query = vehicleAvailabilityQuerySchema.parse({
    dayOfWeek: c.req.query("dayOfWeek"),
    departTimeLocal: c.req.query("departTimeLocal"),
    durationMinutes: c.req.query("durationMinutes"),
    excludeTemplateId: c.req.query("excludeTemplateId") || undefined,
  });
  const vehicles = await getFmsVehiclesAvailabilityPortal(auth.userId, query);
  return c.json({ vehicles }, 200);
});

operatorsRoutes.post("/fms/vehicles", async (c) => {
  const auth = getRequiredAuth(c);
  const body = fmsVehicleUpsertSchema.parse(await c.req.json());
  const res = await upsertFmsVehiclePortal(auth.userId, body);
  return c.json(res, 201);
});

operatorsRoutes.post("/fms/vehicles/bulk-preview", async (c) => {
  const auth = getRequiredAuth(c);
  const body = bulkFileSchema.parse(await c.req.json());
  const preview = await previewBulkFmsPortal(auth.userId, body);
  return c.json(preview, 200);
});

operatorsRoutes.post("/fms/vehicles/bulk-commit", async (c) => {
  const auth = getRequiredAuth(c);
  const { rows } = bulkCommitSchema.parse(await c.req.json());
  const res = await commitBulkFmsPortal(auth.userId, rows);
  return c.json(res, 201);
});

operatorsRoutes.post("/fms/vehicles/:id/override", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = overrideVehicleStatusSchema.parse(await c.req.json());
  const res = await overrideFmsVehicleStatusPortal(auth.userId, id, body);
  return c.json(res, 200);
});

operatorsRoutes.post("/fms/trips/:id/swap-bus", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = swapTripBusSchema.parse(await c.req.json());
  const res = await swapTripBusPortal(auth.userId, id, body);
  return c.json(res, 200);
});

operatorsRoutes.get("/fms/maintenance", async (c) => {
  const auth = getRequiredAuth(c);
  const vehicleId = c.req.query("vehicleId") || undefined;
  const records = await listMaintenanceRecordsPortal(auth.userId, vehicleId);
  return c.json({ records }, 200);
});

operatorsRoutes.post("/fms/maintenance", async (c) => {
  const auth = getRequiredAuth(c);
  const body = maintenanceCreateSchema.parse(await c.req.json());
  const res = await createMaintenanceRecordPortal(auth.userId, body);
  return c.json(res, 201);
});

operatorsRoutes.post("/fms/maintenance/:id/resolve", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const body = maintenanceResolveSchema.parse(await c.req.json());
  const res = await resolveMaintenanceRecordPortal(auth.userId, id, body);
  return c.json(res, 200);
});

operatorsRoutes.get("/fms/reports/weekly", async (c) => {
  const auth = getRequiredAuth(c);
  const { startDate } = weeklyReportQuerySchema.parse({
    startDate: c.req.query("startDate"),
  });
  const report = await getWeeklyFleetReportPortal(auth.userId, startDate);
  return c.json(report, 200);
});

operatorsRoutes.get("/reconciliation", async (c) => {
  const auth = getRequiredAuth(c);
  const query = reconciliationQuerySchema.parse({
    from: c.req.query("from") || undefined,
    to: c.req.query("to") || undefined,
  });
  const ledger = await getReconciliationLedger(auth.userId, query);
  return c.json(ledger, 200);
});

operatorsRoutes.get("/reconciliation/csv", async (c) => {
  const auth = getRequiredAuth(c);
  const query = reconciliationQuerySchema.parse({
    from: c.req.query("from") || undefined,
    to: c.req.query("to") || undefined,
  });
  const ledger = await getReconciliationLedger(auth.userId, query);
  const header = "TicketCode,Passenger,Route,DepartAt,Seats,TotalZMW,PaymentMethod,PaymentRef,PaymentStatus,ConfirmationSource,Status";
  const csvEscape = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = ledger.entries.map((e) =>
    [
      e.ticket_code,
      e.passenger_name,
      `${e.origin} -> ${e.destination}`,
      e.depart_at,
      e.seats,
      e.total,
      e.payment_method,
      e.payment_ref ?? "",
      e.payment_status,
      e.payment_confirmation_source ?? "",
      e.status,
    ]
      .map(csvEscape)
      .join(","),
  );
  c.header("Content-Type", "text/csv; charset=utf-8");
  c.header("Content-Disposition", "attachment; filename=tripagent-reconciliation.csv");
  return c.body([header, ...lines].join("\n"));
});

operatorsRoutes.get("/trips/:id/messages", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const messages = await listDispatchMessages(auth.userId, id);
  return c.json({ messages }, 200);
});

operatorsRoutes.post("/trips/:id/messages", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const { message, messageKind, targetAudience } = dispatchMessageSchema.parse(await c.req.json());
  const created = await sendDispatchMessage(auth.userId, id, message, messageKind, targetAudience);
  return c.json(created, 201);
});

operatorsRoutes.get("/alerts", async (c) => {
  const auth = getRequiredAuth(c);
  const alerts = await getOperatorAlertsPortal(auth.userId);
  return c.json(alerts, 200);
});

operatorsRoutes.post("/messages/:id/acknowledge", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const res = await acknowledgeDispatchMessagePortal(auth.userId, id);
  return c.json(res, 200);
});

operatorsRoutes.post("/messages/acknowledge-all", async (c) => {
  const auth = getRequiredAuth(c);
  const res = await acknowledgeAllDispatchMessagesPortal(auth.userId);
  return c.json(res, 200);
});

operatorsRoutes.post("/messages/:id/escalate", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const res = await escalateDispatchMessagePortal(auth.userId, id);
  return c.json(res, 200);
});

operatorsRoutes.get("/bookings/booth-history", async (c) => {
  const auth = getRequiredAuth(c);
  const dateParam = c.req.query("date") || undefined;
  const data = await getBoothBookingHistoryPortal(auth.userId, dateParam);
  return c.json(data, 200);
});

operatorsRoutes.get("/bookings/:id/receipt", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const data = await getBookingReceiptPortal(auth.userId, id);
  return c.json(data, 200);
});

operatorsRoutes.get("/bookings/lookup/:code", async (c) => {
  const auth = getRequiredAuth(c);
  const { code } = ticketCodeParamSchema.parse({ code: c.req.param("code") });
  const booking = await lookupBookingByCodePortal(auth.userId, code);
  return c.json({ booking }, 200);
});

operatorsRoutes.post("/bookings/on-behalf", async (c) => {
  const auth = getRequiredAuth(c);
  const body = boothBookingSchema.parse(await c.req.json());
  const res = await createBoothBookingPortal(auth.userId, body);
  return c.json(res, 201);
});

operatorsRoutes.post("/bookings/:id/confirm-cash", async (c) => {
  const auth = getRequiredAuth(c);
  const { id } = idParamSchema.parse({ id: c.req.param("id") });
  const res = await confirmCashBookingPortal(auth.userId, id);
  return c.json(res, 200);
});
