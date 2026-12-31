import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { getEnv } from "../../config/env.js";
import { getRequiredAuth, requireAuth, type AppVariables } from "../../middleware/auth.js";
import { ForbiddenError, UnauthorizedError } from "../../middleware/error-handler.js";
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
  type AuthUserDto,
} from "./auth.service.js";

export const authRoutes = new Hono<{ Variables: AppVariables }>();

type AppScope = "web" | "mobile-user" | "mobile-crew";

const REFRESH_COOKIES: Record<AppScope, string> = {
  web: "ta_refresh_web",
  "mobile-user": "ta_refresh_user",
  "mobile-crew": "ta_refresh_crew",
};
const LEGACY_REFRESH_COOKIE = "ta_refresh";

const authLimiter = rateLimit({ keyPrefix: "auth", limit: 15, windowSeconds: 60 });
const otpLimiter = rateLimit({ keyPrefix: "otp", limit: 5, windowSeconds: 60 });

function getAppScope(c: Context): AppScope | null {
  const raw = c.req.header("x-tripagent-app")?.trim().toLowerCase();
  if (raw === "web" || raw === "mobile-user" || raw === "mobile-crew") {
    return raw;
  }
  return null;
}

function getRefreshCookieName(c: Context): string {
  const scope = getAppScope(c);
  return scope ? REFRESH_COOKIES[scope] : LEGACY_REFRESH_COOKIE;
}

function isNativeClient(c: Context): boolean {
  return c.req.header("x-client-platform")?.toLowerCase() === "native";
}

function assertUserAllowedInApp(user: AuthUserDto, scope: AppScope | null): void {
  if (!scope) return;

  const isAdmin = user.roles.includes("admin");
  const opRole = user.operatorRole;
  const isCrewRole = opRole === "dispatcher" || opRole === "driver" || opRole === "conductor";

  if (scope === "mobile-crew") {
    if (isCrewRole) return;
    if (isAdmin) {
      throw new ForbiddenError(
        "Admin accounts must sign in on the Trip Agent Admin Command Center web portal.",
      );
    }
    if (opRole === "owner") {
      throw new ForbiddenError(
        "Company Owner accounts must sign in on the Trip Agent Operator Web Portal, not the Crew App.",
      );
    }
    throw new ForbiddenError(
      "This app is only for Dispatchers, Drivers, and Conductors. Travellers should use the Trip Agent Traveller App.",
    );
  }

  if (scope === "mobile-user") {
    if (!opRole && !isAdmin) return;
    if (isAdmin) {
      throw new ForbiddenError(
        "Admin accounts must sign in on the Trip Agent Admin Command Center web portal.",
      );
    }
    if (opRole === "owner") {
      throw new ForbiddenError(
        "Company Owner accounts must sign in on the Trip Agent Operator Web Portal.",
      );
    }
    throw new ForbiddenError(
      `This account is registered as a ${opRole}. Please sign in on the Trip Agent Crew App instead.`,
    );
  }

  // scope === "web": Admins, Company Owners, and Travellers are allowed.
  // Dispatchers, Drivers, and Conductors MUST use the Crew App.
  if (scope === "web" && isCrewRole && !isAdmin) {
    throw new ForbiddenError(
      `This account is registered as a ${opRole}. Please sign in on the Trip Agent Crew App instead.`,
    );
  }
}

function setRefreshCookie(c: Context, refreshToken: string) {
  const env = getEnv();
  const isHttps = env.COOKIE_SECURE || c.req.header("x-forwarded-proto") === "https";
  const cookieName = getRefreshCookieName(c);
  setCookie(c, cookieName, refreshToken, {
    httpOnly: true,
    secure: isHttps,
    sameSite: "Lax",
    path: "/api/v1/auth",
    maxAge: env.JWT_REFRESH_TTL_DAYS * 86400,
  });
}

function clearRefreshCookie(c: Context) {
  deleteCookie(c, getRefreshCookieName(c), { path: "/api/v1/auth" });
}

async function sessionResponse(
  c: Context,
  session: { accessToken: string; refreshToken: string; expiresAt: string; user: AuthUserDto },
) {
  const scope = getAppScope(c);
  try {
    assertUserAllowedInApp(session.user, scope);
  } catch (err) {
    await logoutSession(session.refreshToken).catch(() => {});
    clearRefreshCookie(c);
    throw err;
  }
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
  return await sessionResponse(c, session);
});

authRoutes.post("/firebase", authLimiter, async (c) => {
  const body = firebaseAuthSchema.parse(await c.req.json());
  const session = await loginWithFirebasePhone(body);
  return await sessionResponse(c, session);
});

authRoutes.post("/email-otp/request", otpLimiter, async (c) => {
  const body = emailOtpRequestSchema.parse(await c.req.json());
  const res = await requestEmailOtp(body.email);
  return c.json(res, 200);
});

authRoutes.post("/email-otp/verify", authLimiter, async (c) => {
  const body = emailOtpVerifySchema.parse(await c.req.json());
  const session = await verifyEmailOtp(body);
  return await sessionResponse(c, session);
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
  const cookieToken = getCookie(c, getRefreshCookieName(c));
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
    return await sessionResponse(c, session);
  } catch (err) {
    clearRefreshCookie(c);
    throw err;
  }
});

authRoutes.post("/logout", async (c) => {
  const cookieToken = getCookie(c, getRefreshCookieName(c));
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
