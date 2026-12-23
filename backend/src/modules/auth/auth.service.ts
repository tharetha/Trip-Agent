import {
  createHash,
  randomBytes,
  randomInt,
  scrypt as scryptCb,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import { getEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import {
  BadRequestError,
  ConflictError,
  UnauthorizedError,
} from "../../middleware/error-handler.js";
import { isBrevoConfigured, sendBrevoEmail } from "../../services/brevo.service.js";
import { normalizePhone } from "./auth.schemas.js";

const scrypt = promisify(scryptCb);
const SCRYPT_KEY_LEN = 64;

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

export interface AuthUserDto {
  id: string;
  email: string | null;
  phone: string | null;
  fullName: string | null;
  jobTitle: string | null;
  roles: string[];
  operatorRole: string | null;
  operatorId: string | null;
  operatorHasConductors: boolean;
  mustChangePassword: boolean;
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  user: AuthUserDto;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, SCRYPT_KEY_LEN)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  if (!salt || !hex) return false;

  const expected = Buffer.from(hex, "hex");
  const actual = (await scrypt(password, salt, expected.length)) as Buffer;
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

async function signAccessToken(
  userId: string,
  email: string | null,
  phone: string | null,
): Promise<{ token: string; expiresAt: string }> {
  const env = getEnv();
  const key = new TextEncoder().encode(env.JWT_SECRET);
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + env.JWT_ACCESS_TTL_SECONDS;

  const token = await new SignJWT({ email, phone, type: "access" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer("tripagent-api")
    .setIssuedAt(nowSec)
    .setExpirationTime(expSec)
    .sign(key);

  return {
    token,
    expiresAt: new Date(expSec * 1000).toISOString(),
  };
}

async function buildUserDto(
  tx: Parameters<Parameters<typeof withDbContext>[1]>[0],
  userId: string,
  fallbackEmail: string | null,
  fallbackPhone: string | null,
): Promise<AuthUserDto> {
  const [userRows, profileRows, roleRows, opRows] = await Promise.all([
    tx<{ email: string | null; phone: string | null; must_change_password: boolean }[]>`
      SELECT email, phone, must_change_password FROM auth.users WHERE id = ${userId}::uuid LIMIT 1
    `,
    tx<{ full_name: string | null; job_title: string | null; phone: string | null }[]>`
      SELECT full_name, job_title, phone FROM public.profiles WHERE id = ${userId}::uuid LIMIT 1
    `,
    tx<{ role: string }[]>`
      SELECT role::text AS role FROM public.user_roles WHERE user_id = ${userId}::uuid
    `,
    tx<{ operator_id: string; role: string; has_conductors: boolean }[]>`
      SELECT
        m.operator_id,
        m.role::text AS role,
        exists (
          SELECT 1 FROM public.operator_members c
          WHERE c.operator_id = m.operator_id AND c.role = 'conductor' AND c.is_active = true
        ) AS has_conductors
      FROM public.operator_members m
      WHERE m.user_id = ${userId}::uuid
        AND m.is_active = true
      LIMIT 1
    `,
  ]);

  const authUser = userRows[0];
  const profile = profileRows[0];
  const op = opRows[0];
  return {
    id: userId,
    email: authUser?.email ?? fallbackEmail,
    phone: authUser?.phone ?? profile?.phone ?? fallbackPhone,
    fullName: profile?.full_name ?? null,
    jobTitle: profile?.job_title ?? null,
    roles: roleRows.map((r) => r.role),
    operatorRole: op?.role ?? null,
    operatorId: op?.operator_id ?? null,
    operatorHasConductors: op?.has_conductors ?? false,
    mustChangePassword: authUser?.must_change_password ?? false,
  };
}

async function createSessionForUser(
  tx: Parameters<Parameters<typeof withDbContext>[1]>[0],
  user: { id: string; email: string | null; phone: string | null },
): Promise<AuthSessionResult> {
  const env = getEnv();
  const rawRefresh = randomBytes(32).toString("hex");
  const refreshHash = hashToken(rawRefresh);
  const refreshExpiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86400 * 1000);

  await tx`
    INSERT INTO auth.sessions (user_id, refresh_token_hash, expires_at)
    VALUES (${user.id}::uuid, ${refreshHash}, ${refreshExpiresAt})
  `;

  const [{ token, expiresAt }, userDto] = await Promise.all([
    signAccessToken(user.id, user.email, user.phone),
    buildUserDto(tx, user.id, user.email, user.phone),
  ]);

  return {
    accessToken: token,
    refreshToken: rawRefresh,
    expiresAt,
    user: userDto,
  };
}

export async function registerUser(input: {
  fullName: string;
  phone?: string;
  email?: string;
  password: string;
}): Promise<{ id: string; email: string | null; phone: string | null; fullName: string }> {
  const normalizedEmail = input.email?.trim() ? input.email.trim().toLowerCase() : null;
  const normalizedPhone = input.phone?.trim() ? normalizePhone(input.phone.trim()) : null;

  if (!normalizedEmail && !normalizedPhone) {
    throw new BadRequestError("Phone number or email is required");
  }

  const passwordHash = await hashPassword(input.password);
  const meta = JSON.stringify({ full_name: input.fullName.trim(), phone: normalizedPhone });

  return withDbContext({ role: "service_role" }, async (tx) => {
    if (normalizedEmail) {
      const existingEmail = await tx<{ id: string }[]>`
        SELECT id FROM auth.users WHERE lower(email) = ${normalizedEmail} LIMIT 1
      `;
      if (existingEmail.length > 0) {
        throw new ConflictError("An account with this email already exists");
      }
    }

    if (normalizedPhone) {
      const existingPhone = await tx<{ id: string }[]>`
        SELECT id FROM auth.users WHERE phone = ${normalizedPhone} LIMIT 1
      `;
      if (existingPhone.length > 0) {
        throw new ConflictError("An account with this phone number already exists");
      }
    }

    const rows = await tx<{ id: string; email: string | null; phone: string | null }[]>`
      INSERT INTO auth.users (email, phone, password_hash, raw_user_meta_data)
      VALUES (${normalizedEmail}, ${normalizedPhone}, ${passwordHash}, ${meta}::jsonb)
      RETURNING id, email, phone
    `;
    const created = rows[0];
    if (!created) throw new Error("Failed to create user");

    return {
      id: created.id,
      email: created.email,
      phone: created.phone,
      fullName: input.fullName.trim(),
    };
  });
}

export async function loginUser(input: {
  identifier: string;
  password: string;
}): Promise<AuthSessionResult> {
  const raw = input.identifier.trim();
  const isEmail = raw.includes("@");
  const normalizedEmail = isEmail ? raw.toLowerCase() : null;
  const normalizedPhone = !isEmail ? normalizePhone(raw) : null;

  return withDbContext({ role: "service_role" }, async (tx) => {
    const users = isEmail
      ? await tx<{ id: string; email: string | null; phone: string | null; password_hash: string }[]>`
          SELECT id, email, phone, password_hash
          FROM auth.users
          WHERE lower(email) = ${normalizedEmail}
          LIMIT 1
        `
      : await tx<{ id: string; email: string | null; phone: string | null; password_hash: string }[]>`
          SELECT id, email, phone, password_hash
          FROM auth.users
          WHERE phone = ${normalizedPhone}
          LIMIT 1
        `;

    const user = users[0];
    if (!user || !user.password_hash || !(await verifyPassword(input.password, user.password_hash))) {
      throw new UnauthorizedError("Invalid login credentials");
    }

    return createSessionForUser(tx, user);
  });
}

export async function loginWithFirebasePhone(input: {
  idToken: string;
  fullName?: string;
}): Promise<AuthSessionResult> {
  const projectId = getEnv().FIREBASE_PROJECT_ID?.trim();
  if (!projectId) {
    throw new BadRequestError(
      "Firebase Phone Authentication is not configured on this server (missing FIREBASE_PROJECT_ID).",
      "FIREBASE_NOT_CONFIGURED",
    );
  }

  let firebaseUid: string;
  let phoneNumber: string;

  try {
    const { payload } = await jwtVerify(input.idToken, FIREBASE_JWKS, {
      algorithms: ["RS256"],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`,
    });

    if (typeof payload.sub !== "string" || typeof payload["phone_number"] !== "string") {
      throw new UnauthorizedError("Firebase token does not contain a verified phone number");
    }
    firebaseUid = payload.sub;
    phoneNumber = normalizePhone(payload["phone_number"]);
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    throw new UnauthorizedError("Invalid or expired Firebase verification token");
  }

  return withDbContext({ role: "service_role" }, async (tx) => {
    const existing = await tx<{ id: string; email: string | null; phone: string | null }[]>`
      SELECT id, email, phone
      FROM auth.users
      WHERE firebase_uid = ${firebaseUid} OR phone = ${phoneNumber}
      LIMIT 1
    `;

    let user = existing[0];
    if (!user) {
      const displayName = input.fullName?.trim() || phoneNumber;
      const meta = JSON.stringify({ full_name: displayName, phone: phoneNumber });
      const created = await tx<{ id: string; email: string | null; phone: string | null }[]>`
        INSERT INTO auth.users (phone, phone_verified, firebase_uid, raw_user_meta_data)
        VALUES (${phoneNumber}, true, ${firebaseUid}, ${meta}::jsonb)
        RETURNING id, email, phone
      `;
      user = created[0];
    } else {
      await tx`
        UPDATE auth.users
        SET phone_verified = true,
            firebase_uid = coalesce(firebase_uid, ${firebaseUid})
        WHERE id = ${user.id}::uuid
      `;
    }

    if (!user) throw new Error("Could not provision user from Firebase token");
    return createSessionForUser(tx, user);
  });
}

export async function requestEmailOtp(email: string): Promise<{ ok: true }> {
  const normalized = email.trim().toLowerCase();
  const code = String(randomInt(100000, 1000000));
  const codeHash = hashToken(code);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await withDbContext({ role: "service_role" }, async (tx) => {
    const userRows = await tx<{ id: string }[]>`
      SELECT id FROM auth.users WHERE lower(email) = ${normalized} LIMIT 1
    `;
    await tx`
      INSERT INTO auth.verification_codes (user_id, target, channel, code_hash, expires_at)
      VALUES (${userRows[0]?.id ?? null}::uuid, ${normalized}, 'email_otp', ${codeHash}, ${expiresAt})
    `;
  });

  await sendBrevoEmail({
    toEmail: normalized,
    subject: "Your Trip Agent sign-in code",
    textContent: `Your Trip Agent verification code is ${code}. It expires in 10 minutes.`,
    htmlContent: `<p>Your Trip Agent verification code is <strong>${code}</strong>.</p><p>It expires in 10 minutes. If you did not request this, ignore this email.</p>`,
  });

  return { ok: true };
}

export async function verifyEmailOtp(input: {
  email: string;
  code: string;
  fullName?: string;
}): Promise<AuthSessionResult> {
  const normalized = input.email.trim().toLowerCase();
  const codeHash = hashToken(input.code.trim());

  return withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<{ id: string; code_hash: string }[]>`
      SELECT id, code_hash
      FROM auth.verification_codes
      WHERE target = ${normalized}
        AND channel = 'email_otp'
        AND consumed_at IS NULL
        AND expires_at > now()
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE
    `;

    const record = rows[0];
    if (!record) {
      throw new UnauthorizedError("Invalid or expired verification code");
    }

    const a = Buffer.from(record.code_hash, "hex");
    const b = Buffer.from(codeHash, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedError("Invalid or expired verification code");
    }

    await tx`UPDATE auth.verification_codes SET consumed_at = now() WHERE id = ${record.id}::uuid`;

    const existing = await tx<{ id: string; email: string | null; phone: string | null }[]>`
      SELECT id, email, phone FROM auth.users WHERE lower(email) = ${normalized} LIMIT 1
    `;
    let user = existing[0];
    if (!user) {
      const displayName = input.fullName?.trim() || normalized.split("@")[0] || "Traveller";
      const meta = JSON.stringify({ full_name: displayName });
      const created = await tx<{ id: string; email: string | null; phone: string | null }[]>`
        INSERT INTO auth.users (email, email_verified, raw_user_meta_data)
        VALUES (${normalized}, true, ${meta}::jsonb)
        RETURNING id, email, phone
      `;
      user = created[0];
    } else {
      await tx`UPDATE auth.users SET email_verified = true WHERE id = ${user.id}::uuid`;
    }

    if (!user) throw new Error("Failed to verify email OTP user");
    return createSessionForUser(tx, user);
  });
}

export async function requestPasswordRecovery(email: string): Promise<{ ok: true }> {
  const normalized = email.trim().toLowerCase();
  if (!isBrevoConfigured()) {
    throw new BadRequestError(
      "Account recovery email is not configured on this server.",
      "BREVO_NOT_CONFIGURED",
    );
  }

  const code = String(randomInt(100000, 1000000));
  const codeHash = hashToken(code);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  const user = await withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<{ id: string }[]>`
      SELECT id FROM auth.users WHERE lower(email) = ${normalized} LIMIT 1
    `;
    const u = rows[0];
    if (!u) return null;

    await tx`
      INSERT INTO auth.verification_codes (user_id, target, channel, code_hash, expires_at)
      VALUES (${u.id}::uuid, ${normalized}, 'password_reset', ${codeHash}, ${expiresAt})
    `;
    return u;
  });

  if (user) {
    await sendBrevoEmail({
      toEmail: normalized,
      subject: "Reset your Trip Agent password",
      textContent: `Your Trip Agent password reset code is ${code}. It expires in 15 minutes.`,
      htmlContent: `<p>Your Trip Agent password reset code is <strong>${code}</strong>.</p><p>It expires in 15 minutes.</p>`,
    });
  }

  return { ok: true };
}

export async function confirmPasswordRecovery(input: {
  email: string;
  code: string;
  newPassword: string;
}): Promise<{ ok: true }> {
  const normalized = input.email.trim().toLowerCase();
  const codeHash = hashToken(input.code.trim());
  const nextPasswordHash = await hashPassword(input.newPassword);

  await withDbContext({ role: "service_role" }, async (tx) => {
    const rows = await tx<{ id: string; user_id: string | null; code_hash: string }[]>`
      SELECT id, user_id, code_hash
      FROM auth.verification_codes
      WHERE target = ${normalized}
        AND channel = 'password_reset'
        AND consumed_at IS NULL
        AND expires_at > now()
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE
    `;

    const record = rows[0];
    if (!record || !record.user_id) {
      throw new UnauthorizedError("Invalid or expired recovery code");
    }

    const a = Buffer.from(record.code_hash, "hex");
    const b = Buffer.from(codeHash, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedError("Invalid or expired recovery code");
    }

    await tx`UPDATE auth.verification_codes SET consumed_at = now() WHERE id = ${record.id}::uuid`;
    await tx`UPDATE auth.users SET password_hash = ${nextPasswordHash} WHERE id = ${record.user_id}::uuid`;
    await tx`UPDATE auth.sessions SET revoked_at = now() WHERE user_id = ${record.user_id}::uuid AND revoked_at IS NULL`;
  });

  return { ok: true };
}

export async function refreshSession(refreshToken: string): Promise<AuthSessionResult> {
  const env = getEnv();
  const incomingHash = hashToken(refreshToken);

  return withDbContext({ role: "service_role" }, async (tx) => {
    const sessions = await tx<{ id: string; user_id: string; email: string | null; phone: string | null }[]>`
      SELECT s.id, s.user_id, u.email, u.phone
      FROM auth.sessions s
      JOIN auth.users u ON u.id = s.user_id
      WHERE s.refresh_token_hash = ${incomingHash}
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
      FOR UPDATE OF s
    `;

    const session = sessions[0];
    if (!session) {
      throw new UnauthorizedError("Session expired. Please sign in again.");
    }

    const nextRefresh = randomBytes(32).toString("hex");
    const nextHash = hashToken(nextRefresh);
    const nextExpiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86400 * 1000);

    await tx`
      UPDATE auth.sessions
      SET refresh_token_hash = ${nextHash},
          expires_at = ${nextExpiresAt}
      WHERE id = ${session.id}
    `;

    const [{ token, expiresAt }, userDto] = await Promise.all([
      signAccessToken(session.user_id, session.email, session.phone),
      buildUserDto(tx, session.user_id, session.email, session.phone),
    ]);

    return {
      accessToken: token,
      refreshToken: nextRefresh,
      expiresAt,
      user: userDto,
    };
  });
}

export async function logoutSession(refreshToken?: string): Promise<void> {
  if (!refreshToken) return;
  const incomingHash = hashToken(refreshToken);

  await withDbContext({ role: "service_role" }, async (tx) => {
    await tx`
      UPDATE auth.sessions
      SET revoked_at = now()
      WHERE refresh_token_hash = ${incomingHash}
        AND revoked_at IS NULL
    `;
  });
}

export async function getAuthenticatedUser(
  userId: string,
  email: string | null,
  phone: string | null,
): Promise<AuthUserDto> {
  return withDbContext({ role: "service_role" }, async (tx) => {
    return buildUserDto(tx, userId, email, phone);
  });
}

export async function updateUserProfile(
  userId: string,
  input: { fullName: string; phone?: string; email?: string },
): Promise<AuthUserDto> {
  const cleanName = input.fullName.trim();
  const normalizedEmail = input.email?.trim() ? input.email.trim().toLowerCase() : null;
  const normalizedPhone = input.phone?.trim() ? normalizePhone(input.phone.trim()) : null;

  if (!normalizedEmail && !normalizedPhone) {
    throw new BadRequestError("Keep at least a phone number or email address on your account");
  }
  if (normalizedPhone && normalizedPhone.length < 9) {
    throw new BadRequestError("Enter a valid phone number (e.g. 0971234567)");
  }

  return withDbContext({ role: "service_role" }, async (tx) => {
    if (normalizedEmail) {
      const dupEmail = await tx<{ id: string }[]>`
        SELECT id FROM auth.users WHERE lower(email) = ${normalizedEmail} AND id <> ${userId}::uuid LIMIT 1
      `;
      if (dupEmail[0]) throw new ConflictError("That email address is already registered to another account");
    }
    if (normalizedPhone) {
      const dupPhone = await tx<{ id: string }[]>`
        SELECT id FROM auth.users WHERE phone = ${normalizedPhone} AND id <> ${userId}::uuid LIMIT 1
      `;
      if (dupPhone[0]) throw new ConflictError("That phone number is already registered to another account");
    }

    const metaPatch = JSON.stringify({ full_name: cleanName });
    await tx`
      UPDATE auth.users
      SET
        email = ${normalizedEmail},
        phone = ${normalizedPhone},
        raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || ${metaPatch}::jsonb
      WHERE id = ${userId}::uuid
    `;

    await tx`
      INSERT INTO public.profiles (id, full_name, phone, updated_at)
      VALUES (${userId}::uuid, ${cleanName}, ${normalizedPhone}, now())
      ON CONFLICT (id) DO UPDATE
      SET full_name = EXCLUDED.full_name,
          phone = EXCLUDED.phone,
          updated_at = now()
    `;

    return buildUserDto(tx, userId, normalizedEmail, normalizedPhone);
  });
}

export async function changeUserPassword(
  userId: string,
  input: { currentPassword?: string; newPassword: string },
): Promise<{ ok: true }> {
  return withDbContext({ role: "service_role" }, async (tx) => {
    const users = await tx<{ id: string; password_hash: string | null }[]>`
      SELECT id, password_hash FROM auth.users WHERE id = ${userId}::uuid LIMIT 1
    `;
    const user = users[0];
    if (!user) throw new UnauthorizedError("Account not found");

    if (user.password_hash) {
      if (!input.currentPassword) {
        throw new BadRequestError("Enter your current password (or 5-digit temporary PIN)");
      }
      const ok = await verifyPassword(input.currentPassword, user.password_hash);
      if (!ok) {
        throw new UnauthorizedError("Current password or temporary PIN is incorrect");
      }
    }

    const nextHash = await hashPassword(input.newPassword);
    await tx`
      UPDATE auth.users
      SET password_hash = ${nextHash},
          must_change_password = false
      WHERE id = ${userId}::uuid
    `;
    return { ok: true };
  });
}

export function getAuthProvidersStatus() {
  const env = getEnv();
  return {
    firebasePhoneEnabled: Boolean(env.FIREBASE_PROJECT_ID?.trim()),
    brevoEmailEnabled: isBrevoConfigured(),
  };
}
