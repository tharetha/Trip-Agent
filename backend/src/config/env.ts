import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().optional(),
  JWT_SECRET: z
    .string()
    .min(32, "JWT_SECRET must be at least 32 characters")
    .default("dev-only-insecure-secret-change-in-production-32chars"),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  CORS_ORIGIN: z
    .string()
    .default(
      "http://localhost:5173,http://localhost:5174,http://localhost:5175,http://localhost:8080,http://localhost:8081,http://localhost:8082,https://localhost,capacitor://localhost,http://localhost",
    ),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  RUN_MIGRATIONS_ON_BOOT: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  FIREBASE_PROJECT_ID: z.string().optional(),
  BREVO_API_KEY: z.string().optional(),
  BREVO_SENDER_EMAIL: z.string().optional(),
  BREVO_SENDER_NAME: z.string().default("Trip Agent"),
  QR_SIGNING_PRIVATE_KEY: z.string().optional(),
  QR_ENCRYPTION_KEY: z.string().min(32).optional(),
  PLATFORM_FEE_PCT: z.coerce.number().min(0).max(50).default(5),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | undefined;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    if (process.env["NODE_ENV"] === "production" && !process.env["JWT_SECRET"]) {
      throw new Error("JWT_SECRET must be explicitly set in production");
    }
    cachedEnv = envSchema.parse(process.env);
  }
  return cachedEnv;
}
