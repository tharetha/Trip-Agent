import { z } from "zod";

const seatTierSchema = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(60),
  price: z.number().positive().max(1000000).nullable(),
  rows: z.array(z.string().trim().min(1).max(4)).max(40),
});

export const seatConfigSchema = z.object({
  leftCols: z.number().int().min(1).max(4).default(2),
  rightCols: z.number().int().min(1).max(4).default(2),
  tiers: z.array(seatTierSchema).max(10).default([]),
});

const stopItemSchema = z.object({
  kind: z.enum(["pickup", "dropoff"]).optional(),
  name: z.string().trim().min(1).max(160),
  stopTime: z
    .string()
    .trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date/time format")
    .nullable()
    .optional(),
  stopTimeLocal: z
    .string()
    .trim()
    .regex(/^\d{2}:\d{2}$/, "Use HH:MM format")
    .nullable()
    .optional(),
  stopSequence: z.number().int().min(1).optional(),
  allowPickup: z.boolean().optional(),
  allowDropoff: z.boolean().optional(),
  arrivalOffsetMinutes: z.number().int().min(0).max(4320).optional(),
  departureOffsetMinutes: z.number().int().min(0).max(4320).optional(),
});

const segmentFareItemSchema = z.object({
  fromStopSequence: z.number().int().min(1),
  toStopSequence: z.number().int().min(2),
  amountZmw: z.number().positive("Segment fare must be positive").max(1000000),
});

export const registerOperatorSchema = z.object({
  name: z.string().trim().min(2, "Company name is required").max(160),
  phone: z.string().trim().min(6, "Phone number is required").max(40),
});

export const dashboardQuerySchema = z.object({
  page: z.coerce.number().int().min(0).max(1000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const isoDatetimeSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date/time format");

export const createTripSchema = z
  .object({
    operatorId: z.string().uuid("Invalid operator ID"),
    routeId: z.string().uuid().nullable().optional(),
    vehicleId: z.string().uuid().nullable().optional(),
    fareVersionId: z.string().uuid().nullable().optional(),
    serviceMode: z.enum(["enroute_segmented", "direct_express"]).default("direct_express"),
    origin: z.string().trim().min(1, "Origin is required").max(120),
    destination: z.string().trim().min(1, "Destination is required").max(120),
    departAt: isoDatetimeSchema.optional(),
    etaAt: isoDatetimeSchema.optional(),
    departTimeLocal: z
      .string()
      .trim()
      .regex(/^\d{2}:\d{2}$/, "Use HH:MM format")
      .optional(),
    etaTimeLocal: z
      .string()
      .trim()
      .regex(/^\d{2}:\d{2}$/, "Use HH:MM format")
      .optional(),
    durationMinutes: z.number().int().min(15).max(4320).optional(),
    price: z.number().positive("Price must be greater than 0").max(1000000),
    seatsTotal: z.number().int().min(1).max(100),
    busType: z.string().trim().min(1).max(50),
    busName: z.string().trim().max(120).nullable().optional(),
    distanceKm: z.number().positive().max(10000).nullable().optional(),
    seatLayout: z.string().trim().max(20).optional().default("2x2"),
    seatConfig: seatConfigSchema.optional(),
    amenities: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    driverUserId: z.string().uuid("Assign a driver from your Team before creating a trip"),
    conductorUserId: z.string().uuid().nullable().optional(),
    scheduleMode: z.enum(["once", "permanent"]).default("once"),
    daysOfWeek: z.array(z.number().int().min(1).max(7)).max(7).optional(),
    horizonDays: z.number().int().min(7).max(90).default(30),
    stops: z.array(stopItemSchema).max(50).default([]),
    segmentFares: z.array(segmentFareItemSchema).max(50).optional(),
  })
  .refine(
    (v) =>
      (Boolean(v.departAt) && Boolean(v.etaAt)) ||
      (v.scheduleMode === "permanent" &&
        Boolean(v.departTimeLocal) &&
        (Boolean(v.etaTimeLocal) || Boolean(v.durationMinutes))),
    "Provide departure and arrival date/time (or time-only schedule for permanent weekly routes)",
  );

export const updateTripSchema = z
  .object({
    live_status: z.enum(["on_time", "delayed", "boarding", "departed", "arrived"]).optional(),
    delay_minutes: z.number().int().min(0).max(1440).optional(),
    status: z.enum(["scheduled", "closed", "cancelled"]).optional(),
    driver_user_id: z.string().uuid().nullable().optional(),
    conductor_user_id: z.string().uuid().nullable().optional(),
    distance_km: z.number().positive().max(10000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "At least one field is required");

export const updateTripGpsSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const updateOperatorBookingSchema = z
  .object({
    status: z.enum(["booked", "boarded", "no_show", "cancelled"]).optional(),
    payment_status: z.enum(["pending", "paid", "refunded"]).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "At least one field is required");

export const addStaffSchema = z
  .object({
    fullName: z.string().trim().min(1, "Enter staff member's full name").max(120).optional(),
    phone: z.string().trim().max(30).optional().or(z.literal("")),
    email: z.string().trim().email("Enter a valid email address").max(255).optional().or(z.literal("")),
    identifier: z.string().trim().max(255).optional(),
    role: z.enum(["dispatcher", "driver", "conductor"]),
  })
  .refine(
    (v) => Boolean(v.phone?.trim() || v.email?.trim() || v.identifier?.trim()),
    "Enter staff phone number or email address",
  );

export const seatBlockSchema = z.object({
  seatNo: z.number().int().min(1).max(100),
  reason: z.enum(["walk_in", "agency", "maintenance"]).default("walk_in"),
  note: z.string().trim().max(200).optional().default(""),
  pickupStopSequence: z.number().int().min(1).optional(),
  dropoffStopSequence: z.number().int().min(2).optional(),
});

export const createRouteSchema = z.object({
  origin: z.string().trim().min(1).max(120),
  destination: z.string().trim().min(1).max(120),
  serviceMode: z.enum(["enroute_segmented", "direct_express"]).default("direct_express"),
  distanceKm: z.number().positive().max(10000).nullable().optional(),
  estimatedDurationMinutes: z.number().int().min(15).max(4320).nullable().optional(),
  stops: z
    .array(
      z.object({
        stopSequence: z.number().int().min(1),
        stopName: z.string().trim().min(1).max(160),
        arrivalOffsetMinutes: z.number().int().min(0).max(4320).default(0),
        departureOffsetMinutes: z.number().int().min(0).max(4320).default(0),
        allowPickup: z.boolean().default(true),
        allowDropoff: z.boolean().default(true),
      }),
    )
    .min(2)
    .max(50),
  masterPriceZmw: z.number().positive().max(1000000),
  segmentFares: z.array(segmentFareItemSchema).max(50).optional(),
});

export const publishFareVersionSchema = z.object({
  masterPriceZmw: z.number().positive().max(1000000),
  segmentFares: z.array(segmentFareItemSchema).min(1).max(50),
  effectiveFrom: isoDatetimeSchema.optional(),
});

export const createVehicleSchema = z.object({
  registrationNo: z.string().trim().min(2).max(40),
  fleetName: z.string().trim().max(120).nullable().optional(),
  busType: z.string().trim().min(1).max(50).default("Standard"),
  seatsTotal: z.number().int().min(1).max(100),
  seatLayout: z.string().trim().max(20).optional().default("2x2"),
  seatConfig: seatConfigSchema.optional(),
  amenities: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
});

export const createTemplateSchema = z.object({
  routeId: z.string().uuid().nullable().optional(),
  vehicleId: z.string().uuid().nullable().optional(),
  fareVersionId: z.string().uuid().nullable().optional(),
  serviceMode: z.enum(["enroute_segmented", "direct_express"]).default("direct_express"),
  origin: z.string().trim().min(1).max(120),
  destination: z.string().trim().min(1).max(120),
  departTimeLocal: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM format"),
  durationMinutes: z.number().int().min(15).max(4320),
  price: z.number().positive().max(1000000),
  seatsTotal: z.number().int().min(1).max(100),
  busType: z.string().trim().min(1).max(50),
  busName: z.string().trim().max(120).nullable().optional(),
  distanceKm: z.number().positive().max(10000).nullable().optional(),
  driverUserId: z.string().uuid("Assign a driver for this recurring route"),
  conductorUserId: z.string().uuid().nullable().optional(),
  isPermanent: z.boolean().default(true),
  seatLayout: z.string().trim().max(20).optional().default("2x2"),
  seatConfig: seatConfigSchema.optional(),
  amenities: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
  stops: z
    .array(
      z.object({
        kind: z.enum(["pickup", "dropoff"]).optional(),
        name: z.string().trim().min(1).max(160),
        offsetMinutes: z.number().int().min(0).max(4320).default(0),
        stopSequence: z.number().int().min(1).optional(),
        allowPickup: z.boolean().optional(),
        allowDropoff: z.boolean().optional(),
      }),
    )
    .max(50)
    .default([]),
  segmentFares: z.array(segmentFareItemSchema).max(50).optional(),
  daysOfWeek: z.array(z.number().int().min(1).max(7)).min(1).max(7),
});

export const generateTemplateSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  daysAhead: z.number().int().min(1).max(60).default(14),
});

export const reconciliationQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const dispatchMessageSchema = z.object({
  message: z.string().trim().min(1).max(1000),
});

export const idParamSchema = z.object({
  id: z.string().uuid("Invalid ID"),
});

export const seatNoParamSchema = z.object({
  id: z.string().uuid("Invalid ID"),
  seatNo: z.coerce.number().int().min(1).max(100),
});

export const userIdParamSchema = z.object({
  userId: z.string().uuid("Invalid user ID"),
});
