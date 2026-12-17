import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../modules/auth/auth.service.js";

describe("password hashing", () => {
  it("verifies a matching password and rejects a wrong password", async () => {
    const hash = await hashPassword("Sup3rS3cretPass!");
    expect(hash).toContain(":");
    await expect(verifyPassword("Sup3rS3cretPass!", hash)).resolves.toBe(true);
    await expect(verifyPassword("wrong-password", hash)).resolves.toBe(false);
  });

  it("rejects malformed hashes", async () => {
    await expect(verifyPassword("anything", "not-a-valid-hash")).resolves.toBe(false);
  });
});
