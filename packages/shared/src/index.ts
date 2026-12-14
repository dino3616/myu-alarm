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
/** Ack results are kept this long so the admin CLI can read them back. */
export const ACK_RESULT_TTL_MS = 24 * 3600 * 1000;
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

/**
 * Confirm-awake (起床確定): みゅ judged the user awake (e.g. from the
 * conversation), so end the 二度寝 guard — GUARDING records and a
 * guard-originated RINGING record — without another wake proof.
 * Deliberately separate from delete: delete-by-time must never stop a
 * ringing alarm (proof required), and this must never touch a normal
 * waiting/ringing alarm. See docs/adr-0003-guard-remote-exit.md.
 */
export function confirmAwakePayload(cmd: { nonce: string; ts: number }): string {
  return `confirm-awake:${cmd.nonce}:${cmd.ts}`;
}

/**
 * Signed alarm command on the /commands/set queue (signature verified
 * in the app). `type` defaults to "set"; delete/disable target
 * hour:minute; confirm-awake has no time target (it ends whatever
 * guard state exists), so hour/minute are absent for it.
 */
export interface SetCommand {
  type?: "set" | "delete" | "disable" | "confirm-awake";
  hour?: number;
  minute?: number;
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

/** Alarm states the app can report back in an ack. */
export const ALARM_STATES = ["waiting", "queued", "ringing", "guarding", "done"] as const;
export type AlarmState = (typeof ALARM_STATES)[number];

/** One remaining alarm record as reported by the app in an ack. */
export interface AckRemainingRecord {
  hour: number;
  minute: number;
  state: AlarmState;
  enabled: boolean;
  /** True when a ringing record came from the 二度寝 guard re-ring. */
  guardOrigin: boolean;
}

/**
 * What the app reports after applying (or dropping) a command.
 *
 * `applied` is the number of records the command actually changed —
 * 0 is a real answer (e.g. delete-by-time during a guard re-ring
 * matched nothing), not a success. Before this, ack carried only the
 * nonce, so a 0-record delete looked identical to a successful one
 * and みゅ claimed "deleted" while the guard kept ringing
 * (2026-12-14). `remaining` is the alarm list after applying, so the
 * caller can see what is still waiting/guarding/ringing.
 */
export interface AckResult {
  nonce: string;
  /** Records changed; null when an old app acked without reporting. */
  applied: number | null;
  remaining: AckRemainingRecord[] | null;
  ackedAt: number;
}

const MAX_ACK_REMAINING = 25;

/**
 * Validate an ack body from the app; returns known fields only.
 * A missing/invalid applied or remaining becomes null (old app),
 * never a fabricated 0 — the caller must be able to tell "applied
 * to 0 records" apart from "unknown".
 */
export function sanitizeAckResult(
  body: Record<string, unknown>,
): { nonce: string; applied: number | null; remaining: AckRemainingRecord[] | null } | null {
  const { nonce, applied, remaining } = body;
  if (typeof nonce !== "string" || !NONCE_PATTERN.test(nonce)) return null;
  const appliedOk =
    Number.isInteger(applied) && (applied as number) >= 0 && (applied as number) <= 100;
  let remainingOut: AckRemainingRecord[] | null = null;
  if (Array.isArray(remaining) && remaining.length <= MAX_ACK_REMAINING) {
    const rows: AckRemainingRecord[] = [];
    let valid = true;
    for (const row of remaining) {
      if (!row || typeof row !== "object") {
        valid = false;
        break;
      }
      const r = row as Record<string, unknown>;
      if (
        !Number.isInteger(r.hour) ||
        (r.hour as number) < 0 ||
        (r.hour as number) > 23 ||
        !Number.isInteger(r.minute) ||
        (r.minute as number) < 0 ||
        (r.minute as number) > 59 ||
        !(ALARM_STATES as readonly string[]).includes(r.state as string) ||
        typeof r.enabled !== "boolean" ||
        typeof r.guardOrigin !== "boolean"
      ) {
        valid = false;
        break;
      }
      rows.push({
        hour: r.hour as number,
        minute: r.minute as number,
        state: r.state as AlarmState,
        enabled: r.enabled,
        guardOrigin: r.guardOrigin,
      });
    }
    if (valid) remainingOut = rows;
  }
  return { nonce, applied: appliedOk ? (applied as number) : null, remaining: remainingOut };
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
  if (typeof nonce !== "string" || !NONCE_PATTERN.test(nonce)) return null;
  if (!Number.isInteger(ts) || (ts as number) <= 0) return null;
  if (typeof sig !== "string" || !SIG_PATTERN.test(sig)) return null;
  if (
    type !== undefined &&
    type !== "set" &&
    type !== "delete" &&
    type !== "disable" &&
    type !== "confirm-awake"
  ) {
    return null;
  }
  if (type === "confirm-awake") {
    // No time target and no options: anything else in the body is
    // dropped, so an unsigned field can never widen what it ends.
    return { type, nonce, ts, sig };
  }
  if (!Number.isInteger(hour) || (hour as number) < 0 || (hour as number) > 23) return null;
  if (!Number.isInteger(minute) || (minute as number) < 0 || (minute as number) > 59) return null;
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
