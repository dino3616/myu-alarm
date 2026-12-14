#!/usr/bin/env bun
// Post a signed alarm delete/disable command to the myu-alarm server.
//
// Usage: bun tools/send-delete.ts <hour> <minute> [--disable]
//        [--wait 30] [--no-wait]
// Removes waiting/guarding alarms at that time (disable: waiting
// only). A ringing alarm is never deleted by time — stopping it
// needs wake proof, or send-confirm-awake.ts for a guard re-ring.
// The resident service applies it after verifying the ECDSA signature.
//
// Waits for the app's ack report by default and prints applied +
// remaining records; applied 0 means nothing matched (e.g. the
// record was ringing). Exit code is non-zero when the ack does not
// arrive in time. Secret values are never printed.
import { deletePayload } from "@myu-alarm/shared";

import {
  ackWaitSec,
  intArg,
  newNonce,
  parseArgs,
  postAdminAndWaitAck,
  signPayload,
} from "./common.ts";

const USAGE =
  "Usage: bun tools/send-delete.ts <hour> <minute> [--disable] [--wait 30] [--no-wait]";

const { positionals, options } = parseArgs(
  process.argv.slice(2),
  { flags: ["disable", "no-wait"], options: ["wait"] },
  USAGE,
);
if (positionals.length !== 2) {
  console.error(USAGE);
  process.exit(2);
}
const hour = intArg(positionals[0], "hour", USAGE);
const minute = intArg(positionals[1], "minute", USAGE);

const cmdType = options.has("disable") ? "disable" : "delete";
const nonce = newNonce();
const ts = Date.now();
const sig = signPayload(deletePayload({ type: cmdType, hour, minute, nonce, ts }));
const body = {
  type: cmdType,
  hour,
  minute,
  nonce,
  ts,
  sig,
};
const acked = await postAdminAndWaitAck("/commands/set", body, nonce, ackWaitSec(options, USAGE));
if (!acked) process.exit(1);
