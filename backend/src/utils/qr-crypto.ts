import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from "node:crypto";
import { getEnv } from "../config/env.js";

let cachedKeys: { privateKey: KeyObject; publicKeyPem: string } | undefined;

function getEd25519Keys(): { privateKey: KeyObject; publicKeyPem: string } {
  if (cachedKeys) return cachedKeys;

  const env = getEnv();
  if (env.QR_SIGNING_PRIVATE_KEY?.trim()) {
    const privateKey = createPrivateKey(env.QR_SIGNING_PRIVATE_KEY.trim());
    const publicKey = createPublicKey(privateKey);
    cachedKeys = {
      privateKey,
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    };
    return cachedKeys;
  }

  // Deterministic Ed25519 PKCS8 seed derived from JWT_SECRET when no explicit keypair is provided
  const seed = createHash("sha256")
    .update(`tripagent-ed25519-manifest:${env.JWT_SECRET}`, "utf8")
    .digest();
  // PKCS#8 v1 wrapper for a 32-byte Ed25519 seed (RFC 8410)
  const pkcs8Prefix = Buffer.from("302e020100300506032b657004220420", "hex");
  const der = Buffer.concat([pkcs8Prefix, seed]);
  try {
    const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
    const publicKey = createPublicKey(privateKey);
    cachedKeys = {
      privateKey,
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    };
  } catch {
    const pair = generateKeyPairSync("ed25519");
    cachedKeys = {
      privateKey: pair.privateKey,
      publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    };
  }
  return cachedKeys;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function signOfflineManifest(payloadJson: string): {
  signatureBase64: string;
  publicKeyPem: string;
} {
  const { privateKey, publicKeyPem } = getEd25519Keys();
  const sig = sign(null, Buffer.from(payloadJson, "utf8"), privateKey);
  return {
    signatureBase64: sig.toString("base64"),
    publicKeyPem,
  };
}
