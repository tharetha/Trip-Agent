import { z } from "zod";

export const verifyTicketSchema = z.object({
  token: z.string().trim().min(1).max(300),
  tripId: z.string().uuid("Invalid trip ID"),
  board: z.boolean().default(false),
  action: z.enum(["inspect", "board", "disembark"]).optional(),
  stopSequence: z.number().int().min(1).optional(),
});

export const tripIdParamSchema = z.object({
  id: z.string().uuid("Invalid trip ID"),
});

export const manifestQuerySchema = z.object({
  stopSequence: z.coerce.number().int().min(1).optional(),
});

export const advanceStopParamSchema = z.object({
  id: z.string().uuid("Invalid trip ID"),
  seq: z.coerce.number().int().min(1),
});

export const advanceStopBodySchema = z.object({
  event: z.enum(["arrive", "boarding", "depart", "skip"]),
});

export const syncOfflineScansSchema = z.object({
  scans: z
    .array(
      z.object({
        token: z.string().trim().regex(/^[A-Za-z0-9_-]{140,260}$/),
        tripId: z.string().uuid(),
        action: z.enum(["board", "disembark"]).default("board"),
        stopSequence: z.number().int().min(1).optional(),
        scannedAt: z.string().optional(),
      }),
    )
    .min(1)
    .max(200),
});
