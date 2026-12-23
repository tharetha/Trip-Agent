import { z } from "zod";

export const driverTripIdParamSchema = z.object({
  id: z.string().uuid("Invalid trip ID"),
});

export const tripStateSchema = z.object({
  action: z.enum(["start", "end"]),
});

export const fmsTransitionSchema = z.object({
  targetState: z.enum(["AT_DEPARTURE_STATION", "EN_ROUTE", "ARRIVED"]),
  idempotencyKey: z.string().trim().min(6).max(120),
  deviceTimestamp: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Invalid device timestamp"),
  startOdometerKm: z.number().min(0).optional(),
  endOdometerKm: z.number().min(0).optional(),
  tapLatitude: z.number().min(-90).max(90).nullable().optional(),
  tapLongitude: z.number().min(-180).max(180).nullable().optional(),
});

export const fmsSyncSchema = z.object({
  transitions: z
    .array(
      fmsTransitionSchema.extend({
        tripId: z.string().uuid(),
      }),
    )
    .min(1)
    .max(100),
});

export const emergencyBreakdownSchema = z.object({
  issueCategory: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional().default(""),
  odometerKm: z.number().min(0).optional(),
  tapLatitude: z.number().min(-90).max(90).nullable().optional(),
  tapLongitude: z.number().min(-180).max(180).nullable().optional(),
});

export const emergencyMessageSchema = z.object({
  message: z.string().trim().min(2).max(1000),
  tapLatitude: z.number().min(-90).max(90).nullable().optional(),
  tapLongitude: z.number().min(-180).max(180).nullable().optional(),
});

export const telemetrySchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  heading: z.number().min(0).max(360).nullable().optional(),
  speedKmh: z.number().min(0).max(250).nullable().optional(),
  altitudeM: z.number().min(-500).max(6000).nullable().optional(),
});
