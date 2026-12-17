import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { getEnv } from "../../config/env.js";
import { getRequiredAuth, requireAuth, type AppVariables } from "../../middleware/auth.js";
import { UnauthorizedError } from "../../middleware/error-handler.js";
import { rateLimit } from "../../middleware/rate-limit.js";
import {
  changePasswordSchema,
  emailOtpRequestSchema,
  emailOtpVerifySchema,
  firebaseAuthSchema,
  loginSchema,
  recoveryRequestSchema,
  recoveryResetSchema,
  registerSchema,
  updateProfileSchema,
} from "./auth.schemas.js";
import {
  changeUserPassword,
  confirmPasswordRecovery,
  getAuthenticatedUser,
  getAuthProvidersStatus,
  loginUser,
  loginWithFirebasePhone,
  logoutSession,
  refreshSession,
  registerUser,
  requestEmailOtp,
  requestPasswordRecovery,
  updateUserProfile,
  verifyEmailOtp,
} from "./auth.service.js";

export const authRoutes = new Hono<{ Variables: AppVariables }>();

const REFRESH_COOKIE_NAME = "ta_refresh";
const authLimiter = rateLimit({ keyPrefix: "auth", limit: 15, windowSeconds: 60 });
const otpLimiter = rateLimit({ keyPrefix: "otp", limit: 5, windowSeconds: 60 });

function isNativeClient(c: Context): boolean {
  return c.req.header("x-client-platform")?.toLowerCase() === "native";
}

function setRefreshCookie(c: Context, refreshToken: string) {
  const env = getEnv();
  const isHttps = env.COOKIE_SECURE || c.req.header("x-forwarded-proto") === "https";
  setCookie(c, REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: isHttps,
    sameSite: "Lax",
    path: "/api/v1/auth",
    maxAge: env.JWT_REFRESH_TTL_DAYS * 86400,
  });
}

function clearRefreshCookie(c: Context) {
  deleteCookie(c, REFRESH_COOKIE_NAME, { path: "/api/v1/auth" });
}

function sessionResponse(
  c: Context,
  session: { accessToken: string; refreshToken: string; expiresAt: string; user: unknown },
) {
  setRefreshCookie(c, session.refreshToken);
  return c.json(
    {
      accessToken: session.accessToken,
      expiresAt: session.expiresAt,
      user: session.user,
      ...(isNativeClient(c) ? { refreshToken: session.refreshToken } : {}),
    },
    200,
  );
}

authRoutes.get("/providers", (c) => {
  return c.json(getAuthProvidersStatus(), 200);
});

authRoutes.post("/register", authLimiter, async (c) => {
  const body = registerSchema.parse(await c.req.json());
  const user = await registerUser({
    fullName: body.fullName,
    password: body.password,
    ...(body.phone ? { phone: body.phone } : {}),
    ...(body.email ? { email: body.email } : {}),
  });
  return c.json({ user }, 201);
});

authRoutes.post("/login", authLimiter, async (c) => {
  const body = loginSchema.parse(await c.req.json());
  const identifier = (body.identifier || body.email || "").trim();
  const session = await loginUser({ identifier, password: body.password });
  return sessionResponse(c, session);
});

authRoutes.post("/firebase", authLimiter, async (c) => {
  const body = firebaseAuthSchema.parse(await c.req.json());
  const session = await loginWithFirebasePhone(body);
  return sessionResponse(c, session);
});

authRoutes.post("/email-otp/request", otpLimiter, async (c) => {
  const body = emailOtpRequestSchema.parse(await c.req.json());
  const res = await requestEmailOtp(body.email);
  return c.json(res, 200);
});

authRoutes.post("/email-otp/verify", authLimiter, async (c) => {
  const body = emailOtpVerifySchema.parse(await c.req.json());
  const session = await verifyEmailOtp(body);
  return sessionResponse(c, session);
});

authRoutes.post("/recovery/request", otpLimiter, async (c) => {
  const body = recoveryRequestSchema.parse(await c.req.json());
  const res = await requestPasswordRecovery(body.email);
  return c.json(res, 200);
});

authRoutes.post("/recovery/reset", authLimiter, async (c) => {
  const body = recoveryResetSchema.parse(await c.req.json());
  const res = await confirmPasswordRecovery(body);
  clearRefreshCookie(c);
  return c.json(res, 200);
});

authRoutes.post("/refresh", async (c) => {
  const cookieToken = getCookie(c, REFRESH_COOKIE_NAME);
  let bodyToken: string | undefined;
  if (!cookieToken && isNativeClient(c)) {
    const raw = (await c.req.json().catch(() => ({}))) as { refreshToken?: unknown };
    if (typeof raw.refreshToken === "string" && raw.refreshToken.length >= 16) {
      bodyToken = raw.refreshToken;
    }
  }
  const token = cookieToken || bodyToken;
  if (!token) {
    clearRefreshCookie(c);
    throw new UnauthorizedError("No refresh session present");
  }
  try {
    const session = await refreshSession(token);
    return sessionResponse(c, session);
  } catch (err) {
    clearRefreshCookie(c);
    throw err;
  }
});

authRoutes.post("/logout", async (c) => {
  const cookieToken = getCookie(c, REFRESH_COOKIE_NAME);
  let bodyToken: string | undefined;
  if (!cookieToken && isNativeClient(c)) {
    const raw = (await c.req.json().catch(() => ({}))) as { refreshToken?: unknown };
    if (typeof raw.refreshToken === "string") bodyToken = raw.refreshToken;
  }
  await logoutSession(cookieToken || bodyToken);
  clearRefreshCookie(c);
  return c.json({ ok: true }, 200);
});

authRoutes.get("/me", requireAuth, async (c) => {
  const auth = getRequiredAuth(c);
  const user = await getAuthenticatedUser(auth.userId, auth.email, auth.phone);
  return c.json({ user }, 200);
});

authRoutes.patch("/profile", requireAuth, async (c) => {
  const auth = getRequiredAuth(c);
  const body = updateProfileSchema.parse(await c.req.json());
  const user = await updateUserProfile(auth.userId, {
    fullName: body.fullName,
    ...(body.phone ? { phone: body.phone } : {}),
    ...(body.email ? { email: body.email } : {}),
  });
  return c.json({ user }, 200);
});

authRoutes.post("/change-password", requireAuth, async (c) => {
  const auth = getRequiredAuth(c);
  const body = changePasswordSchema.parse(await c.req.json());
  const res = await changeUserPassword(auth.userId, {
    newPassword: body.newPassword,
    ...(body.currentPassword ? { currentPassword: body.currentPassword } : {}),
  });
  return c.json(res, 200);
});
