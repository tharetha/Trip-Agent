import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { getEnv } from "../config/env.js";

let cachedKeys: { privateKey: KeyObject; publicKey: KeyObject; publicKeyPem: string } | undefined;
let cachedAesKey: Buffer | undefined;

const QR_ENVELOPE_VERSION = 0x01;
const QR_IV_LEN = 12;
const QR_TAG_LEN = 16;
const QR_TOKEN_LEN = 32;
const QR_SIG_LEN = 64;
const QR_SIG_DOMAIN = Buffer.from("tripagent-qr-v1:", "utf8");

function getEd25519Keys(): { privateKey: KeyObject; publicKey: KeyObject; publicKeyPem: string } {
  if (cachedKeys) return cachedKeys;

  const env = getEnv();
  if (env.QR_SIGNING_PRIVATE_KEY?.trim()) {
    const privateKey = createPrivateKey(env.QR_SIGNING_PRIVATE_KEY.trim());
    const publicKey = createPublicKey(privateKey);
    cachedKeys = {
      privateKey,
      publicKey,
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
      publicKey,
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    };
  } catch {
    const pair = generateKeyPairSync("ed25519");
    cachedKeys = {
      privateKey: pair.privateKey,
      publicKey: pair.publicKey,
      publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    };
  }
  return cachedKeys;
}

function getQrAesKey(): Buffer {
  if (cachedAesKey) return cachedAesKey;
  const env = getEnv();
  const secret = env.QR_ENCRYPTION_KEY?.trim() || env.JWT_SECRET;
  cachedAesKey = createHash("sha256")
    .update(`tripagent-qr-aes256gcm-v1:${secret}`, "utf8")
    .digest();
  return cachedAesKey;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Seals a 64-char hex bearer token into an opaque, encrypted, Ed25519-signed base64url string:
 *   AES-256-GCM( [version=0x01][32B token][64B Ed25519 sig] ) -> base64url( IV || Tag || Ciphertext )
 * - Normal QR scanners see only opaque random-looking characters (no readable prefix or PII).
 * - Deterministic IV derived via HMAC-SHA256(key, token) is nonce-unique per random bearer token
 *   and allows offline manifest matching via SHA-256(qrPayload) without exposing server keys.
 */
export function sealQrToken(verificationTokenHex: string): string {
  const clean = verificationTokenHex.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(clean)) {
    throw new Error("Invalid verification token format");
  }

  const tokenBytes = Buffer.from(clean, "hex");
  const { privateKey } = getEd25519Keys();
  const sig = sign(null, Buffer.concat([QR_SIG_DOMAIN, tokenBytes]), privateKey);

  const plaintext = Buffer.concat([
    Buffer.from([QR_ENVELOPE_VERSION]),
    tokenBytes,
    sig,
  ]);

  const aesKey = getQrAesKey();
  const iv = createHmac("sha256", aesKey)
    .update("iv:")
    .update(tokenBytes)
    .digest()
    .subarray(0, QR_IV_LEN);

  const cipher = createCipheriv("aes-256-gcm", aesKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([iv, authTag, ciphertext]).toString("base64url");
}

/**
 * Decrypts and verifies an opaque Trip Agent QR payload.
 * Returns the raw 64-char hex bearer token only if both the AES-256-GCM tag
 * and the Ed25519 server signature are authentic; otherwise returns null.
 */
export function openQrToken(opaquePayload: string): string | null {
  const trimmed = opaquePayload.trim();
  if (!/^[A-Za-z0-9_-]{140,260}$/.test(trimmed)) return null;

  let raw: Buffer;
  try {
    raw = Buffer.from(trimmed, "base64url");
  } catch {
    return null;
  }

  const expectedLen = QR_IV_LEN + QR_TAG_LEN + 1 + QR_TOKEN_LEN + QR_SIG_LEN;
  if (raw.length !== expectedLen) return null;

  const iv = raw.subarray(0, QR_IV_LEN);
  const authTag = raw.subarray(QR_IV_LEN, QR_IV_LEN + QR_TAG_LEN);
  const ciphertext = raw.subarray(QR_IV_LEN + QR_TAG_LEN);

  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv("aes-256-gcm", getQrAesKey(), iv);
    decipher.setAuthTag(authTag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    return null;
  }

  if (plaintext[0] !== QR_ENVELOPE_VERSION) return null;
  const tokenBytes = plaintext.subarray(1, 1 + QR_TOKEN_LEN);
  const sigBytes = plaintext.subarray(1 + QR_TOKEN_LEN);
  if (tokenBytes.length !== QR_TOKEN_LEN || sigBytes.length !== QR_SIG_LEN) return null;

  try {
    const { publicKey } = getEd25519Keys();
    const ok = verify(null, Buffer.concat([QR_SIG_DOMAIN, tokenBytes]), publicKey, sigBytes);
    if (!ok) return null;
  } catch {
    return null;
  }

  return tokenBytes.toString("hex");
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
