import { z } from "zod";

export function normalizePhone(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, "");
  if (cleaned.startsWith("+")) return cleaned;
  if (cleaned.startsWith("0") && cleaned.length === 10) {
    return `+260${cleaned.slice(1)}`;
  }
  if (cleaned.startsWith("260") && cleaned.length === 12) {
    return `+${cleaned}`;
  }
  return cleaned;
}

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(1, "Full name is required").max(120),
    phone: z.string().trim().min(9, "Enter a valid phone number").max(30).optional().or(z.literal("")),
    email: z.string().trim().email("Enter a valid email address").max(255).optional().or(z.literal("")),
    password: z.string().min(8, "Password must be at least 8 characters").max(128),
  })
  .refine((v) => Boolean(v.phone?.trim() || v.email?.trim()), {
    message: "Phone number or email is required",
  });

export const loginSchema = z
  .object({
    identifier: z.string().trim().min(3).max(255).optional(),
    email: z.string().trim().min(3).max(255).optional(),
    password: z.string().min(1, "Password is required").max(128),
  })
  .refine((v) => Boolean(v.identifier?.trim() || v.email?.trim()), {
    message: "Phone number or email is required",
  });

export const firebaseAuthSchema = z.object({
  idToken: z.string().min(20, "Invalid Firebase ID token"),
  fullName: z.string().trim().max(120).optional(),
});

export const emailOtpRequestSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255),
});

export const emailOtpVerifySchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit verification code"),
  fullName: z.string().trim().max(120).optional(),
});

export const recoveryRequestSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255),
});

export const recoveryResetSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit recovery code"),
  newPassword: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export const updateProfileSchema = z
  .object({
    fullName: z.string().trim().min(1, "Full name is required").max(120),
    phone: z.string().trim().max(30).optional().or(z.literal("")),
    email: z.string().trim().email("Enter a valid email address").max(255).optional().or(z.literal("")),
  })
  .refine((v) => Boolean(v.phone?.trim() || v.email?.trim()), {
    message: "Keep at least a phone number or email address on your account",
  });

export const changePasswordSchema = z.object({
  currentPassword: z.string().max(128).optional().or(z.literal("")),
  newPassword: z.string().min(8, "New password must be at least 8 characters").max(128),
});
