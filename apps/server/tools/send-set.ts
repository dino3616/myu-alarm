#!/usr/bin/env bun
// Post a signed alarm-ADD command to the myu-alarm server (Cloudflare Workers).
//
// Adds an alarm; existing alarms are kept (same time already waiting
// updates that alarm). Commands queue server-side, so back-to-back
// sets (2:00 then 2:30) are both delivered.
//
// Usage: bun tools/send-set.ts <hour> <minute> [--fade 30] [--guard 1]
//        [--window 60] [--inactive 15] [--wait 30] [--no-wait]
// The resident service in the app long-polls continuously and applies
// it after verifying the ECDSA signature. Waits for the app's ack
// report by default (applied + remaining records); exit code is
// non-zero when the ack does not arrive in time — the command then
// stays queued for its 10-minute TTL. Secret values are never printed.
import { setPayload } from "@myu-alarm/shared";

import {
  ackWaitSec,
  intArg,
  newNonce,
  parseArgs,
  postAdminAndWaitAck,
  signPayload,
} from "./common.ts";

const USAGE =
  "Usage: bun tools/send-set.ts <hour> <minute> [--fade 30] [--guard 1] [--window 60] [--inactive 15] [--wait 30] [--no-wait]";

const { positionals, options } = parseArgs(
  process.argv.slice(2),
  { flags: ["no-wait"], options: ["fade", "guard", "window", "inactive", "wait"] },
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

const nonce = newNonce();
const ts = Date.now();
const sig = signPayload(setPayload({ hour, minute, fade, guard, window: windowMin, inactive, nonce, ts }));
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
const acked = await postAdminAndWaitAck("/commands/set", body, nonce, ackWaitSec(options, USAGE));
if (!acked) process.exit(1);
