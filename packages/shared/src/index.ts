/**
 * Shared remote-command protocol between the mobile app and the server.
 *
 * Protocol v2 (2026-12-13, breaking): commands are signed with ECDSA
 * P-256. The private key lives only on みゅ's machine
 * (apps/server/.signing-key.pem); the app embeds only the public key
 * below, so extracting the APK yields nothing that can sign. The old
 * HMAC STOP_SECRET was embedded in the APK (BuildConfig) and is gone.
 * See docs/adr-0002-command-signing.md.
 */

/** ECDSA P-256 public key, SPKI DER base64. Public: safe to commit. */
export const COMMAND_PUBLIC_KEY_SPKI_BASE64 =
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEBKXAsp5emj4uz2ZB+0LUu456dCtWxOG2ckyApOiHT8q+ta6JCXTpsaPWKnP7TBXUDM/YJAPBhIcnbvnbcfGVqQ==";

export const SESSION_ID_PATTERN = /^[A-Z2-9]{6}$/;
/** Commands older than this are dropped (matches app-side freshness check). */
export const COMMAND_TTL_MS = 10 * 60 * 1000;
export const MAX_COMMAND_QUEUE = 50;
export const MAX_LONG_POLL_SEC = 25;
/** Commands are tiny JSON; anything larger is abuse or a bug. */
export const MAX_REQUEST_BODY_BYTES = 16 * 1024;
/** Stop codes are single-session and short-lived; drop them after a day. */
export const STOP_COMMAND_TTL_MS = 24 * 3600 * 1000;
export const NONCE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** ECDSA P-256 signature (DER), base64url. ~70-72 bytes -> 94-96 chars. */
export const SIG_PATTERN = /^[A-Za-z0-9_-]{80,120}$/;

/** Canonical payloads that get signed. App and tools must agree byte-for-byte. */
export function setPayload(cmd: {
  hour: number;
  minute: number;
  fade: number;
  guard: number;
  window: number;
  inactive: number;
  nonce: string;
  ts: number;
}): string {
  return `set:${cmd.hour}:${cmd.minute}:${cmd.fade}:${cmd.guard}:${cmd.window}:${cmd.inactive}:${cmd.nonce}:${cmd.ts}`;
}

export function deletePayload(cmd: {
  type: "delete" | "disable";
  hour: number;
  minute: number;
  nonce: string;
  ts: number;
}): string {
  return `${cmd.type}:${cmd.hour}:${cmd.minute}:${cmd.nonce}:${cmd.ts}`;
}

export function stopPayload(cmd: { session: string; nonce: string; ts: number }): string {
  return `stop:${cmd.session}:${cmd.nonce}:${cmd.ts}`;
}

/** Signed set-alarm command (signature verified in the app). */
export interface SetCommand {
  hour: number;
  minute: number;
  fade?: number;
  vibe?: number;
  pattern?: number;
  earphone?: number;
  guard?: number;
  window?: number;
  inactive?: number;
  confirm?: number;
  delete?: boolean;
  disable?: boolean;
  nonce: string;
  ts: number;
  sig: string;
}

export interface StopCommand {
  type: "stop";
  session: string;
  nonce: string;
  ts: number;
  sig: string;
}

/** Validate a stop-command body; returns known fields only, or null. */
export function sanitizeStopCommand(
  body: Record<string, unknown>,
): { nonce: string; ts: number; sig: string } | null {
  const { nonce, ts, sig } = body;
  if (typeof nonce !== "string" || !NONCE_PATTERN.test(nonce)) return null;
  if (!Number.isInteger(ts) || (ts as number) <= 0) return null;
  if (typeof sig !== "string" || !SIG_PATTERN.test(sig)) return null;
  return { nonce, ts: ts as number, sig };
}

/** Optional integer fields of a set command and their valid ranges. */
const SET_INT_FIELDS: Record<string, [number, number]> = {
  fade: [0, 3600],
  vibe: [1, 255],
  pattern: [0, 2],
  earphone: [0, 1],
  guard: [0, 1],
  window: [1, 480],
  inactive: [1, 240],
  confirm: [0, 1],
};

/**
 * Validate a set/delete/disable command body and return a copy with
 * only known fields, or null when invalid. The server must not store
 * or forward arbitrary admin-supplied fields verbatim: an unbounded
 * extra field would bloat Durable Object storage and reach the app
 * unsigned. (Signature verification itself stays in the app.)
 */
export function sanitizeSetCommand(
  body: Record<string, unknown>,
): Record<string, unknown> | null {
  const { hour, minute, nonce, ts, sig, type } = body;
  if (!Number.isInteger(hour) || (hour as number) < 0 || (hour as number) > 23) return null;
  if (!Number.isInteger(minute) || (minute as number) < 0 || (minute as number) > 59) return null;
  if (typeof nonce !== "string" || !NONCE_PATTERN.test(nonce)) return null;
  if (!Number.isInteger(ts) || (ts as number) <= 0) return null;
  if (typeof sig !== "string" || !SIG_PATTERN.test(sig)) return null;
  if (type !== undefined && type !== "set" && type !== "delete" && type !== "disable") {
    return null;
  }
  const out: Record<string, unknown> = {};
  if (type !== undefined) out.type = type;
  out.hour = hour;
  out.minute = minute;
  for (const [field, [min, max]] of Object.entries(SET_INT_FIELDS)) {
    const value = body[field];
    if (value === undefined) continue;
    if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
      return null;
    }
    out[field] = value;
  }
  for (const field of ["delete", "disable"] as const) {
    const value = body[field];
    if (value === undefined) continue;
    if (typeof value !== "boolean") return null;
    out[field] = value;
  }
  out.nonce = nonce;
  out.ts = ts;
  out.sig = sig;
  return out;
}
