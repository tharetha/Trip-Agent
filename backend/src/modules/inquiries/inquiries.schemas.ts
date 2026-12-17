import { z } from "zod";

export const createInquirySchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  contact: z.string().trim().min(3, "Contact is required").max(160),
  message: z.string().trim().min(1, "Message is required").max(4000),
});
