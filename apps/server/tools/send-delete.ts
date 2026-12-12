#!/usr/bin/env bun
// Post a signed alarm delete/disable command to the myu-alarm server.
//
// Usage: bun tools/send-delete.ts <hour> <minute> [--disable]
// Removes (or disables) waiting alarms at that time. The resident
// service applies it after verifying the HMAC signature.
// Secret values are never printed.
import { hmacHex, intArg, newNonce, parseArgs, postAdmin, readStopSecret } from "./common.ts";

const USAGE = "Usage: bun tools/send-delete.ts <hour> <minute> [--disable]";

const { positionals, options } = parseArgs(
  process.argv.slice(2),
  { flags: ["disable"] },
  USAGE,
);
if (positionals.length !== 2) {
  console.error(USAGE);
  process.exit(2);
}
const hour = intArg(positionals[0], "hour", USAGE);
const minute = intArg(positionals[1], "minute", USAGE);

const cmdType = options.has("disable") ? "disable" : "delete";
const secret = readStopSecret();
const nonce = newNonce();
const ts = Date.now();
const payload = `${cmdType}:${hour}:${minute}:${nonce}:${ts}`;
const sig = hmacHex(secret, payload);
const body = {
  type: cmdType,
  hour,
  minute,
  nonce,
  ts,
  sig,
};
await postAdmin("/commands/set", body);
