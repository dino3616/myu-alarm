import { FADE_OPTIONS, GUARD_INACTIVITY_OPTIONS, GUARD_WINDOW_OPTIONS } from "./alarm-settings";
import type { AlarmSettings, VibPattern } from "./alarm-settings";

export interface RemoteSetCommand {
  hour: number;
  minute: number;
  patch: Partial<AlarmSettings>;
  serverUrl?: string;
  deviceToken?: string;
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
  const server = q.get("server");
  const token = q.get("token");
  const cmd: RemoteSetCommand = { hour, minute, patch };
  if (server && /^https:\/\//.test(server)) cmd.serverUrl = server;
  if (token && /^[A-Za-z0-9_-]{8,128}$/.test(token)) cmd.deviceToken = token;
  return cmd;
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
  code: string;
}

/**
 * Parse a remote-stop deep link: myualarm://stop?session=K7QX2M&code=123456
 * The code is the HMAC stop code for that session; the app verifies it
 * locally, so only someone who knows the secret (みゅ) can stop the alarm.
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
  const code = parsed.searchParams.get("code") ?? "";
  if (!/^[A-Za-z0-9]{4,16}$/.test(session)) return null;
  if (!/^\d{6}$/.test(code)) return null;
  return { session, code };
}
