import { FADE_OPTIONS, GUARD_INACTIVITY_OPTIONS, GUARD_WINDOW_OPTIONS } from "./alarm-settings";
import type { AlarmSettings, VibPattern } from "./alarm-settings";

export interface RemoteSetCommand {
  hour: number;
  minute: number;
  patch: Partial<AlarmSettings>;
}

export interface ConnectCommand {
  serverUrl: string;
  deviceToken: string;
}

/**
 * Parse a remote-set deep link:
 *   myualarm://set?hour=8&minute=0&fade=30&vibe=200&pattern=0&earphone=1&guard=1&window=60&inactive=15
 * hour/minute are required; the rest optionally patch settings.
 * Returns null for anything that is not a valid set command.
 */
export function parseRemoteSet(url: string): RemoteSetCommand | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "myualarm:") return null;
  const action = parsed.hostname || parsed.pathname.replace(/^\//, "");
  if (action !== "set") return null;

  const q = parsed.searchParams;
  const hour = intParam(q, "hour", 0, 23);
  const minute = intParam(q, "minute", 0, 59);
  if (hour === null || minute === null) return null;

  const patch: Partial<AlarmSettings> = {};
  const fade = intParam(q, "fade", 0, 3600);
  if (fade !== null && (FADE_OPTIONS as readonly number[]).includes(fade)) {
    patch.fadeSec = fade;
  }
  const vibe = intParam(q, "vibe", 1, 255);
  if (vibe !== null) patch.vibAmp = vibe;
  const pattern = intParam(q, "pattern", 0, 2);
  if (pattern !== null) patch.vibPattern = pattern as VibPattern;
  const earphone = intParam(q, "earphone", 0, 1);
  if (earphone !== null) patch.earphoneOnly = earphone === 1;
  const guard = intParam(q, "guard", 0, 1);
  if (guard !== null) patch.guardEnabled = guard === 1;
  const windowMin = intParam(q, "window", 1, 480);
  if (windowMin !== null && (GUARD_WINDOW_OPTIONS as readonly number[]).includes(windowMin)) {
    patch.guardWindowMin = windowMin;
  }
  const inactive = intParam(q, "inactive", 1, 240);
  if (inactive !== null && (GUARD_INACTIVITY_OPTIONS as readonly number[]).includes(inactive)) {
    patch.guardInactivityMin = inactive;
  }
  const confirm = intParam(q, "confirm", 0, 1);
  if (confirm !== null) patch.guardConfirmMode = confirm as 0 | 1;
  // Connection parameters are NOT accepted here: a set link must
  // never be able to rewrite where the app polls (that would cut
  // みゅ off). Connection changes go through myualarm://connect,
  // which the app confirms with the user when already configured.
  return { hour, minute, patch };
}

/**
 * Parse a connection link: myualarm://connect?server=https://...&token=...
 * First connection applies immediately; rewriting an existing
 * connection requires in-app confirmation (see app.tsx).
 */
export function parseConnect(url: string): ConnectCommand | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "myualarm:") return null;
  const action = parsed.hostname || parsed.pathname.replace(/^\//, "");
  if (action !== "connect") return null;
  const server = parsed.searchParams.get("server") ?? "";
  const token = parsed.searchParams.get("token") ?? "";
  if (!/^https:\/\/[^\s]+$/.test(server)) return null;
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(token)) return null;
  return { serverUrl: server, deviceToken: token };
}

function intParam(q: URLSearchParams, name: string, min: number, max: number): number | null {
  const raw = q.get(name);
  if (raw === null || !/^-?\d+$/.test(raw)) return null;
  const value = Number.parseInt(raw, 10);
  if (value < min || value > max) return null;
  return value;
}

export interface RemoteStopCommand {
  session: string;
  nonce: string;
  ts: number;
  sig: string;
}

/**
 * Parse a remote-stop deep link:
 *   myualarm://stop?session=K7QX2M&nonce=...&ts=...&sig=...
 * The signature is ECDSA over `stop:<session>:<nonce>:<ts>`, verified
 * natively against the embedded public key. Only みゅ (private-key
 * holder) can produce it. There is no manual stop code anymore.
 */
export function parseRemoteStop(url: string): RemoteStopCommand | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "myualarm:") return null;
  const action = parsed.hostname || parsed.pathname.replace(/^\//, "");
  if (action !== "stop") return null;
  const session = parsed.searchParams.get("session") ?? "";
  const nonce = parsed.searchParams.get("nonce") ?? "";
  const tsRaw = parsed.searchParams.get("ts") ?? "";
  const sig = parsed.searchParams.get("sig") ?? "";
  if (!/^[A-Z2-9]{6}$/.test(session)) return null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(nonce)) return null;
  if (!/^\d+$/.test(tsRaw)) return null;
  if (!/^[A-Za-z0-9_-]{80,120}$/.test(sig)) return null;
  return { session, nonce, ts: Number(tsRaw), sig };
}
