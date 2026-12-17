import { verify } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { sha256Hex, signOfflineManifest } from "../utils/qr-crypto.js";

describe("security controls: rate limiting & offline Ed25519 manifest signing", () => {
  beforeAll(() => {
    process.env["DATABASE_URL"] = "postgres://postgres:postgres@localhost:5432/tripagent";
    process.env["JWT_SECRET"] = "test-secret-key-at-least-32-characters-long";
  });

  it("signs and verifies offline boarding manifests with Ed25519 without exposing raw tokens", () => {
    const rawToken = "a".repeat(64);
    const tokenHash = sha256Hex(rawToken);
    expect(tokenHash).not.toBe(rawToken);
    expect(tokenHash).toHaveLength(64);

    const payload = JSON.stringify({ tripId: "123", entries: [{ tokenHash }] });
    const { signatureBase64, publicKeyPem } = signOfflineManifest(payload);

    const ok = verify(
      null,
      Buffer.from(payload, "utf8"),
      publicKeyPem,
      Buffer.from(signatureBase64, "base64"),
    );
    expect(ok).toBe(true);
  });

  it("rate-limits repeated requests to /api/v1/inquiries", async () => {
    const app = createApp();
    let lastStatus = 200;
    for (let i = 0; i < 6; i++) {
      const res = await app.request("/api/v1/inquiries", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Real-IP": "203.0.113.55",
        },
        body: JSON.stringify({}),
      });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});
