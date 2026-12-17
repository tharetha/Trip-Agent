import type { MiddlewareHandler } from "hono";
import { jwtVerify } from "jose";
import { getEnv } from "../config/env.js";
import { UnauthorizedError } from "./error-handler.js";

export interface AuthSession {
  userId: string;
  email: string | null;
  phone: string | null;
  role: "authenticated";
}

export type AppVariables = {
  auth: AuthSession | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getJwtKey(): Uint8Array {
  return new TextEncoder().encode(getEnv().JWT_SECRET);
}

async function verifyBearerToken(header: string | undefined): Promise<AuthSession | null> {
  if (!header) return null;
  if (!header.startsWith("Bearer ")) {
    throw new UnauthorizedError("Only Bearer tokens are supported");
  }
  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    throw new UnauthorizedError("Missing Bearer token");
  }

  try {
    const { payload } = await jwtVerify(token, getJwtKey(), {
      algorithms: ["HS256"],
      issuer: "tripagent-api",
    });

    if (
      payload["type"] !== "access" ||
      typeof payload.sub !== "string" ||
      !UUID_RE.test(payload.sub)
    ) {
      throw new UnauthorizedError("Invalid access token");
    }

    const email = typeof payload["email"] === "string" ? payload["email"] : null;
    const phone = typeof payload["phone"] === "string" ? payload["phone"] : null;

    return {
      userId: payload.sub,
      email,
      phone,
      role: "authenticated",
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    throw new UnauthorizedError("Invalid or expired token");
  }
}

export const optionalAuth: MiddlewareHandler<{ Variables: AppVariables }> = async (c, next) => {
  const header = c.req.header("authorization");
  if (!header) {
    c.set("auth", null);
    return next();
  }
  const session = await verifyBearerToken(header);
  c.set("auth", session);
  return next();
};

export const requireAuth: MiddlewareHandler<{ Variables: AppVariables }> = async (c, next) => {
  const header = c.req.header("authorization");
  const session = await verifyBearerToken(header);
  if (!session) {
    throw new UnauthorizedError("Sign in required");
  }
  c.set("auth", session);
  return next();
};

export function getRequiredAuth(c: { get: (key: "auth") => AuthSession | null }): AuthSession {
  const auth = c.get("auth");
  if (!auth) throw new UnauthorizedError("Sign in required");
  return auth;
}
