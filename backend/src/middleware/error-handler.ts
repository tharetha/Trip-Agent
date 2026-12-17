import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";

export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;

  constructor(status: ContentfulStatusCode, code: string, message: string) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
  }
}

export class BadRequestError extends AppError {
  constructor(message: string, code = "BAD_REQUEST") {
    super(400, code, message);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required", code = "UNAUTHORIZED") {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Forbidden", code = "FORBIDDEN") {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Not found", code = "NOT_FOUND") {
    super(404, code, message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code = "CONFLICT") {
    super(409, code, message);
  }
}

interface PostgresErrorLike {
  code?: string;
  message?: string;
}

function asPostgresError(err: unknown): PostgresErrorLike | null {
  if (typeof err !== "object" || err === null) return null;
  const candidate = err as Record<string, unknown>;
  if (typeof candidate["code"] === "string") {
    return {
      code: candidate["code"],
      message: typeof candidate["message"] === "string" ? candidate["message"] : undefined,
    };
  }
  return null;
}

export function mapPostgresError(err: unknown): AppError | null {
  const pg = asPostgresError(err);
  if (!pg?.code) return null;

  const msg = pg.message ?? "Database operation failed";

  switch (pg.code) {
    case "P0001": {
      // PL/pgSQL RAISE EXCEPTION from domain triggers & functions
      const lower = msg.toLowerCase();
      if (lower.includes("sign in")) return new UnauthorizedError(msg);
      if (lower.includes("not authorized") || lower.includes("confirmation required")) {
        return new ForbiddenError(msg);
      }
      if (lower.includes("already registered") || lower.includes("just taken")) {
        return new ConflictError(msg);
      }
      return new BadRequestError(msg, "DOMAIN_RULE_VIOLATION");
    }
    case "23505":
      return new ConflictError("Resource already exists or seat was just taken");
    case "42501":
      return new ForbiddenError("You do not have permission to perform this action");
    case "22P02":
      return new BadRequestError("Invalid identifier or parameter format", "INVALID_INPUT");
    case "23503":
    case "23514":
    case "22007":
    case "22008":
      return new BadRequestError("Invalid data provided", "CONSTRAINT_VIOLATION");
    default:
      return null;
  }
}

export function handleAppError(err: unknown, c: Context): Response {
  if (err instanceof AppError) {
    return c.json({ error: { code: err.code, message: err.message } }, err.status);
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    const issues = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    if (process.env["NODE_ENV"] !== "test") {
      console.warn("[backend] Validation error (400):", c.req.method, c.req.path, issues);
    }
    const readable = first
      ? first.path.length > 0
        ? `${first.path.join(".")}: ${first.message}`
        : first.message
      : "Invalid request payload";
    return c.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: readable,
          issues,
        },
      },
      400,
    );
  }

  const pgMapped = mapPostgresError(err);
  if (pgMapped) {
    return c.json({ error: { code: pgMapped.code, message: pgMapped.message } }, pgMapped.status);
  }

  console.error("[backend] Unhandled error:", err);
  return c.json(
    { error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" } },
    500,
  );
}
