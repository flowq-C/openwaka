import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const LARK_MAX_TIMESTAMP_SKEW_SECONDS = 300;

/** Compute the Lark / Feishu webhook signature: SHA-256(timestamp + nonce + encryptKey + rawBody). */
export function computeLarkSignature(timestamp: string, nonce: string, encryptKey: string, rawBody: string): string {
  return createHash("sha256")
    .update(timestamp, "utf8")
    .update(nonce, "utf8")
    .update(encryptKey, "utf8")
    .update(rawBody, "utf8")
    .digest("hex");
}

/** Constant-time string equality for secrets, tokens, and hex digests. */
function safeTokenEqual(actual: unknown, expected: string): boolean {
  if (typeof actual !== "string" || !actual || !expected) return false;
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Verify X-Lark-Signature plus a 5-minute replay window on X-Lark-Request-Timestamp. */
export function verifyLarkSignature(input: {
  timestamp: string | null;
  nonce: string | null;
  signature: string | null;
  encryptKey: string;
  rawBody: string;
  nowMs?: number;
}): boolean {
  const { timestamp, nonce, signature, encryptKey, rawBody, nowMs = Date.now() } = input;
  if (!timestamp || !nonce || !signature || !encryptKey) return false;
  if (!/^\d{9,13}$/.test(timestamp.trim())) return false;
  const parsed = Number(timestamp.trim());
  // Lark sends Unix epoch seconds (10 digits), though tests may pass milliseconds if 13 digits.
  const timestampSec = timestamp.trim().length >= 13 ? Math.floor(parsed / 1000) : parsed;
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isFinite(timestampSec) || Math.abs(nowSec - timestampSec) > LARK_MAX_TIMESTAMP_SKEW_SECONDS) {
    return false;
  }
  const expected = computeLarkSignature(timestamp, nonce, encryptKey, rawBody);
  return safeTokenEqual(signature.trim().toLowerCase(), expected);
}

/** Decrypt a Lark / Feishu AES-256-CBC encrypted webhook body using the app's Encrypt Key. */
export function decryptLarkPayload(encrypt: string, encryptKey: string): string {
  if (!encrypt || !encryptKey) throw new Error("lark_decrypt_failed");
  const key = createHash("sha256").update(encryptKey, "utf8").digest();
  const raw = Buffer.from(encrypt, "base64");
  if (raw.length < 32) throw new Error("lark_decrypt_failed");
  const iv = raw.subarray(0, 16);
  const ciphertext = raw.subarray(16);
  const decipher = createDecipheriv("aes-256-cbc", key, iv);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/** Encrypt a plaintext JSON body using Lark's AES-256-CBC format (primarily for tests). */
export function encryptLarkPayload(plaintext: string, encryptKey: string, iv = randomBytes(16)): string {
  const key = createHash("sha256").update(encryptKey, "utf8").digest();
  const cipher = createCipheriv("aes-256-cbc", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, encrypted]).toString("base64");
}

export type VerifiedLarkWebhook =
  | { ok: true; kind: "url_verification"; challenge: string }
  | { ok: true; kind: "event"; payload: Record<string, unknown> }
  | { ok: false; reason: string };

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Strictly verify and decrypt an inbound Lark webhook request.
 * - Rejects unencrypted plaintext requests (Encrypt Key is mandatory).
 * - Requires valid Verification Token on every payload.
 * - Requires valid X-Lark-Signature + 5-minute timestamp window on every event/callback
 *   (and on url_verification whenever signature headers are provided).
 */
export function verifyAndDecryptLarkWebhook(input: {
  headers: Headers;
  rawBody: string;
  encryptKey: string;
  verificationToken: string;
  nowMs?: number;
}): VerifiedLarkWebhook {
  const { headers, rawBody, encryptKey, verificationToken, nowMs = Date.now() } = input;
  let envelope: Record<string, unknown> | null;
  try {
    envelope = asObject(JSON.parse(rawBody));
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  const encrypted = envelope?.encrypt;
  if (typeof encrypted !== "string" || !encrypted) {
    return { ok: false, reason: "encryption_required" };
  }

  let decryptedText: string;
  try {
    decryptedText = decryptLarkPayload(encrypted, encryptKey);
  } catch {
    return { ok: false, reason: "decrypt_failed" };
  }

  let payload: Record<string, unknown> | null;
  try {
    payload = asObject(JSON.parse(decryptedText));
  } catch {
    return { ok: false, reason: "invalid_decrypted_json" };
  }
  if (!payload) return { ok: false, reason: "invalid_decrypted_json" };

  const timestamp = headers.get("x-lark-request-timestamp");
  const nonce = headers.get("x-lark-request-nonce");
  const signature = headers.get("x-lark-signature");
  const hasAnySigHeader = Boolean(timestamp || nonce || signature);

  if (payload.type === "url_verification") {
    if (hasAnySigHeader && !verifyLarkSignature({ timestamp, nonce, signature, encryptKey, rawBody, nowMs })) {
      return { ok: false, reason: "invalid_signature" };
    }
    if (!safeTokenEqual(payload.token, verificationToken)) {
      return { ok: false, reason: "invalid_token" };
    }
    if (typeof payload.challenge !== "string" || !payload.challenge) {
      return { ok: false, reason: "missing_challenge" };
    }
    return { ok: true, kind: "url_verification", challenge: payload.challenge };
  }

  if (!verifyLarkSignature({ timestamp, nonce, signature, encryptKey, rawBody, nowMs })) {
    return { ok: false, reason: "invalid_signature" };
  }

  const header = asObject(payload.header);
  const token = header?.token ?? payload.token;
  if (!safeTokenEqual(token, verificationToken)) {
    return { ok: false, reason: "invalid_token" };
  }

  return { ok: true, kind: "event", payload };
}
