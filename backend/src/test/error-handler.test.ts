import { describe, expect, it } from "vitest";
import {
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
  mapPostgresError,
} from "../middleware/error-handler.js";

describe("mapPostgresError", () => {
  it("maps unique violation to 409 ConflictError", () => {
    const mapped = mapPostgresError({ code: "23505", message: "duplicate key" });
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(mapped?.status).toBe(409);
  });

  it("maps insufficient privilege to 403 ForbiddenError", () => {
    const mapped = mapPostgresError({ code: "42501", message: "permission denied" });
    expect(mapped).toBeInstanceOf(ForbiddenError);
    expect(mapped?.status).toBe(403);
  });

  it("maps PL/pgSQL sign-in exception to 401 UnauthorizedError", () => {
    const mapped = mapPostgresError({ code: "P0001", message: "Please sign in to book" });
    expect(mapped).toBeInstanceOf(UnauthorizedError);
    expect(mapped?.status).toBe(401);
  });

  it("maps PL/pgSQL taken-seat exception to 409 ConflictError", () => {
    const mapped = mapPostgresError({
      code: "P0001",
      message: "Sorry, one of those seats was just taken. Please choose again.",
    });
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(mapped?.status).toBe(409);
  });
});
