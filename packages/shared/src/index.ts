/**
 * Shared remote-command protocol between the mobile app and the server.
 * Wire format must stay compatible with deployed clients/servers:
 * changing these shapes breaks already-installed apps.
 */

export const SESSION_ID_PATTERN = /^[A-Z2-9]{6}$/;
export const STOP_CODE_PATTERN = /^\d{6}$/;
/** Commands older than this are dropped (matches app-side freshness check). */
export const COMMAND_TTL_MS = 10 * 60 * 1000;
export const MAX_COMMAND_QUEUE = 50;
export const MAX_LONG_POLL_SEC = 25;
/** Commands are tiny JSON; anything larger is abuse or a bug. */
export const MAX_REQUEST_BODY_BYTES = 16 * 1024;
/** Stop codes are single-session and short-lived; drop them after a day. */
export const STOP_COMMAND_TTL_MS = 24 * 3600 * 1000;
export const NONCE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** HMAC-SHA256 hex, exactly as the admin tools produce it. */
export const SIG_PATTERN = /^[0-9a-f]{64}$/;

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
  code: string;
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
