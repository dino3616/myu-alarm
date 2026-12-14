#!/usr/bin/env bun
// Post a signed remote-stop command to the myu-alarm server (Cloudflare Workers).
//
// Usage: bun tools/send-stop.ts <session-id> [--wait 30] [--no-wait]
// Signs `stop:<session>:<nonce>:<ts>` with the ECDSA private key
// (apps/server/.signing-key.pem). The app long-polls the server and
// verifies the signature with its embedded public key. Waits for the
// app's ack report by default (applied + remaining records, so the
// guard state after the proof stop is visible); exit code is
// non-zero when the ack does not arrive in time. Secret values are
// never printed.
import { stopPayload } from "@myu-alarm/shared";

import {
  ackWaitSec,
  newNonce,
  parseArgs,
  postAdminAndWaitAck,
  signPayload,
} from "./common.ts";

const USAGE = "Usage: bun tools/send-stop.ts <session-id> [--wait 30] [--no-wait]";

const { positionals, options } = parseArgs(
  process.argv.slice(2),
  { flags: ["no-wait"], options: ["wait"] },
  USAGE,
);
if (positionals.length !== 1) {
  console.error(USAGE);
  process.exit(2);
}
const session = (positionals[0] ?? "").trim().toUpperCase();
const nonce = newNonce();
const ts = Date.now();
const sig = signPayload(stopPayload({ session, nonce, ts }));
const acked = await postAdminAndWaitAck(
  `/sessions/${session}/stop`,
  { nonce, ts, sig },
  nonce,
  ackWaitSec(options, USAGE),
);
if (!acked) process.exit(1);
