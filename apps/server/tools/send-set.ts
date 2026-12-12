#!/usr/bin/env bun
// Post a signed alarm-ADD command to the myu-alarm server (Cloudflare Workers).
//
// Adds an alarm; existing alarms are kept (same time already waiting
// updates that alarm). Commands queue server-side, so back-to-back
// sets (2:00 then 2:30) are both delivered.
//
// Usage: bun tools/send-set.ts <hour> <minute> [--fade 30] [--guard 1]
//        [--window 60] [--inactive 15]
// The resident service in the app polls once a minute and applies it after
// verifying the HMAC signature. Secret values are never printed.
import { hmacHex, intArg, newNonce, parseArgs, postAdmin, readStopSecret } from "./common.ts";

const USAGE =
  "Usage: bun tools/send-set.ts <hour> <minute> [--fade 30] [--guard 1] [--window 60] [--inactive 15]";

const { positionals, options } = parseArgs(
  process.argv.slice(2),
  { options: ["fade", "guard", "window", "inactive"] },
  USAGE,
);
if (positionals.length !== 2) {
  console.error(USAGE);
  process.exit(2);
}
const hour = intArg(positionals[0], "hour", USAGE);
const minute = intArg(positionals[1], "minute", USAGE);
const fade = intArg(options.get("fade") ?? "30", "--fade", USAGE);
const guard = intArg(options.get("guard") ?? "1", "--guard", USAGE);
const windowMin = intArg(options.get("window") ?? "60", "--window", USAGE);
const inactive = intArg(options.get("inactive") ?? "15", "--inactive", USAGE);

const secret = readStopSecret();
const nonce = newNonce();
const ts = Date.now();
const payload = `set:${hour}:${minute}:${fade}:${guard}:${windowMin}:${inactive}:${nonce}:${ts}`;
const sig = hmacHex(secret, payload);
const body = {
  hour,
  minute,
  fade,
  guard,
  window: windowMin,
  inactive,
  nonce,
  ts,
  sig,
};
await postAdmin("/commands/set", body);
