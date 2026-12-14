#!/usr/bin/env bun
// Post a signed confirm-awake （起床確定） command to the myu-alarm server.
//
// Usage: bun tools/send-confirm-awake.ts [--wait 30] [--no-wait]
//
// Ends the 二度寝 guard remotely: GUARDING records and a
// guard-originated RINGING record become done, without another wake
// proof. Use it when みゅ has judged from the conversation that the
// user is up and moving. It never touches a normal waiting/ringing
// alarm (those still need proof / their own time).
//
// Waits for the app's ack report by default and prints applied +
// remaining records; applied 0 means no guard state existed. Exit
// code is non-zero when the ack does not arrive in time — "queued"
// alone is not "stopped". Secret values are never printed.
import { confirmAwakePayload } from "@myu-alarm/shared";

import {
  ackWaitSec,
  newNonce,
  parseArgs,
  postAdminAndWaitAck,
  signPayload,
} from "./common.ts";

const USAGE = "Usage: bun tools/send-confirm-awake.ts [--wait 30] [--no-wait]";

const { positionals, options } = parseArgs(
  process.argv.slice(2),
  { flags: ["no-wait"], options: ["wait"] },
  USAGE,
);
if (positionals.length !== 0) {
  console.error(USAGE);
  process.exit(2);
}

const nonce = newNonce();
const ts = Date.now();
const sig = signPayload(confirmAwakePayload({ nonce, ts }));
const body = { type: "confirm-awake", nonce, ts, sig };
const acked = await postAdminAndWaitAck("/commands/set", body, nonce, ackWaitSec(options, USAGE));
if (!acked) process.exit(1);
