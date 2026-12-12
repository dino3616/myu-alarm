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
