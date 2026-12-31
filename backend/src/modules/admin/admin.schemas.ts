import { z } from "zod";

export const adminIdParamSchema = z.object({
  id: z.string().uuid("Invalid ID"),
});

export const approveOperatorSchema = z.object({
  approved: z.boolean(),
});

export const reviewOperatorDocSchema = z.object({
  status: z.enum(["pending", "approved", "rejected"]),
  adminNotes: z.string().trim().max(400).optional(),
  expiresAt: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").nullable().optional(),
});

export const updateAdminRecordSchema = z
  .object({
    status: z.enum(["new", "contacted", "confirmed", "completed", "cancelled"]).optional(),
    staff_notes: z.string().max(4000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "At least one field is required");

export const createDiscrepancySchema = z.object({
  kind: z.enum(["user", "operator", "payment", "telemetry", "system"]),
  severity: z.enum(["low", "medium", "high"]).default("medium"),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).default(""),
  operatorId: z.string().uuid().nullable().optional(),
  tripId: z.string().uuid().nullable().optional(),
  bookingId: z.string().uuid().nullable().optional(),
});

export const updateDiscrepancySchema = z
  .object({
    status: z.enum(["open", "investigating", "resolved"]).optional(),
    severity: z.enum(["low", "medium", "high"]).optional(),
    resolutionNotes: z.string().max(2000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "At least one field is required");

export const createPromoSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/, "Promo code may contain letters, numbers, - and _"),
  description: z.string().trim().max(300).default(""),
  discountType: z.enum(["percent", "fixed"]),
  discountValue: z.number().positive().max(100000),
  maxUses: z.number().int().positive().max(1000000).nullable().optional(),
  validUntil: z
    .string()
    .trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid expiry date")
    .nullable()
    .optional(),
});

export const updatePromoSchema = z.object({
  active: z.boolean(),
});

export const systemMaintenanceSchema = z.object({
  action: z.enum(["sweep_holds", "materialize_recurring"]),
});
