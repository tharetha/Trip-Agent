import { z } from "zod";

export const driverTripIdParamSchema = z.object({
  id: z.string().uuid("Invalid trip ID"),
});

export const tripStateSchema = z.object({
  action: z.enum(["start", "end"]),
});

export const telemetrySchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  heading: z.number().min(0).max(360).nullable().optional(),
  speedKmh: z.number().min(0).max(250).nullable().optional(),
  altitudeM: z.number().min(-500).max(6000).nullable().optional(),
});
