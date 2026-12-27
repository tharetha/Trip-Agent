import { z } from "zod";

export const createParcelSchema = z.object({
  tripId: z.string().uuid("Select a valid bus trip"),
  senderName: z.string().trim().min(2).max(160),
  senderPhone: z.string().trim().min(6).max(40),
  senderEmail: z.string().trim().email().max(255).optional().or(z.literal("")),
  receiverName: z.string().trim().min(2).max(160),
  receiverPhone: z.string().trim().min(6).max(40),
  receiverEmail: z.string().trim().email().max(255).optional().or(z.literal("")),
  originTerminal: z.string().trim().min(1).max(160),
  destinationTerminal: z.string().trim().min(1).max(160),
  originStopSequence: z.coerce.number().int().positive().optional(),
  destinationStopSequence: z.coerce.number().int().positive().optional(),
  weightKg: z.coerce.number().positive().max(500),
  dimensions: z.string().trim().max(80).optional().default(""),
  description: z.string().trim().max(300).optional().default(""),
  feeAmount: z.coerce.number().min(0).max(100000),
  paymentModel: z.enum(["sender_pays", "receiver_pays"]),
  codAmount: z.coerce.number().min(0).max(100000).nullable().optional(),
  paymentMethod: z.enum(["cash", "mobile_money", "card"]).default("cash"),
  notes: z.string().trim().max(500).optional().default(""),
});

export const updateParcelSchema = z.object({
  tripId: z.string().uuid("Select a valid bus trip").optional(),
  senderName: z.string().trim().min(2).max(160).optional(),
  senderPhone: z.string().trim().min(6).max(40).optional(),
  senderEmail: z.string().trim().email().max(255).optional().or(z.literal("")),
  receiverName: z.string().trim().min(2).max(160).optional(),
  receiverPhone: z.string().trim().min(6).max(40).optional(),
  receiverEmail: z.string().trim().email().max(255).optional().or(z.literal("")),
  originTerminal: z.string().trim().min(1).max(160).optional(),
  destinationTerminal: z.string().trim().min(1).max(160).optional(),
  originStopSequence: z.coerce.number().int().positive().optional(),
  destinationStopSequence: z.coerce.number().int().positive().optional(),
  weightKg: z.coerce.number().positive().max(500).optional(),
  dimensions: z.string().trim().max(80).optional(),
  description: z.string().trim().max(300).optional(),
  feeAmount: z.coerce.number().min(0).max(100000).optional(),
  paymentModel: z.enum(["sender_pays", "receiver_pays"]).optional(),
  codAmount: z.coerce.number().min(0).max(100000).nullable().optional(),
  paymentMethod: z.enum(["cash", "mobile_money", "card"]).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const parcelCodeParamSchema = z.object({
  code: z.string().trim().min(4).max(40),
});

export const parcelIdParamSchema = z.object({
  id: z.string().uuid("Invalid ID"),
});

export const parcelListQuerySchema = z.object({
  status: z.string().trim().max(40).optional(),
  terminal: z.string().trim().max(120).optional(),
  from: z.string().trim().max(30).optional(),
  to: z.string().trim().max(30).optional(),
});

export const bindParcelSchema = z.object({
  tripId: z.string().uuid().optional(),
});

export const pickupParcelSchema = z.object({
  pickupOtp: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit pickup OTP from the receiver"),
  paymentMethod: z.enum(["cash", "mobile_money", "card"]).optional().default("cash"),
  codCollected: z.boolean().optional().default(true),
});

export const parcelExceptionSchema = z.object({
  exceptionType: z.enum(["damaged", "lost", "not_reachable", "wrong_terminal", "cod_dispute", "other"]),
  description: z.string().trim().min(3).max(600),
});

export const resolveParcelExceptionSchema = z.object({
  status: z.enum(["in_progress", "resolved"]).default("resolved"),
  resolutionNotes: z.string().trim().min(2).max(600),
});

export const publicOtpRequestSchema = z.object({
  trackingCode: z.string().trim().min(4).max(40),
  channel: z.enum(["sms", "email"]).optional(),
  phone: z.string().trim().max(40).optional().default(""),
  email: z.string().trim().max(255).optional().default(""),
});

export const publicOtpVerifySchema = z.object({
  trackingCode: z.string().trim().min(4).max(40),
  otp: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit OTP"),
  phone: z.string().trim().max(40).optional().default(""),
  email: z.string().trim().max(255).optional().default(""),
});
