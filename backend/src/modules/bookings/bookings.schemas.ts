import { z } from "zod";

const passengerItemSchema = z.object({
  seatNo: z.number().int().positive(),
  name: z.string().trim().min(1, "Passenger name is required").max(120),
  phone: z.string().trim().max(30).optional().default(""),
  gender: z.enum(["male", "female", "other", "prefer_not_to_say"]).optional(),
  ageRange: z.enum(["child_teen", "adult", "senior"]).optional(),
  hasInfant: z.boolean().optional().default(false),
  healthNotes: z.string().trim().max(300).optional().default(""),
});

export const singleBookingLegSchema = z.object({
  tripId: z.string().uuid("Invalid trip ID"),
  passengerName: z.string().trim().min(1, "Name is required").max(120),
  phone: z.string().trim().min(9, "Phone number must be at least 9 digits").max(30),
  seats: z
    .array(z.number().int().positive())
    .min(1, "Select at least 1 seat")
    .max(6, "You can select up to 6 seats"),
  passengers: z.array(passengerItemSchema).max(6).optional().default([]),
  pickupStopId: z.string().uuid().nullable().optional(),
  dropoffStopId: z.string().uuid().nullable().optional(),
  pickupStopSequence: z.number().int().min(1).nullable().optional(),
  dropoffStopSequence: z.number().int().min(2).nullable().optional(),
  paymentMethod: z.enum(["airtel", "mtn", "zamtel", "cash"]),
  paymentRef: z.string().trim().max(120).optional().default(""),
});

export const createBookingSchema = z.union([
  singleBookingLegSchema,
  z.object({
    outbound: singleBookingLegSchema,
    returnTrip: singleBookingLegSchema.optional(),
  }),
]);

export const myTripsQuerySchema = z.object({
  page: z.coerce.number().int().min(0).max(10000).default(0),
});

export const ticketCodeParamSchema = z.object({
  code: z.string().trim().min(1).max(32),
});

export const bookingIdParamSchema = z.object({
  id: z.string().uuid("Invalid booking ID"),
});

export const rateBookingSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional().default(""),
});
