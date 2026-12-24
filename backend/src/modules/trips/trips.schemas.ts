import { z } from "zod";

export const searchTripsQuerySchema = z.object({
  from: z.string().trim().max(100).default(""),
  to: z.string().trim().max(100).default(""),
  date: z
    .string()
    .trim()
    .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Invalid date format (YYYY-MM-DD)")
    .default(""),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  operatorId: z.string().uuid().optional(),
});

export const tripIdParamSchema = z.object({
  id: z.string().uuid("Invalid trip ID"),
});

export const segmentQuoteQuerySchema = z
  .object({
    pickupSeq: z.coerce.number().int().min(1).optional(),
    dropoffSeq: z.coerce.number().int().min(2).optional(),
  })
  .refine(
    (v) =>
      (v.pickupSeq === undefined && v.dropoffSeq === undefined) ||
      (v.pickupSeq !== undefined && v.dropoffSeq !== undefined && v.dropoffSeq > v.pickupSeq),
    "dropoffSeq must be greater than pickupSeq",
  );
