#!/usr/bin/env bun
// Post a signed remote-stop command to the myu-alarm server (Cloudflare Workers).
//
// Usage: bun tools/send-stop.ts <session-id>
// Signs `stop:<session>:<nonce>:<ts>` with the ECDSA private key
// (apps/server/.signing-key.pem). The app long-polls the server and
// verifies the signature with its embedded public key. Secret values
// are never printed.
import { stopPayload } from "@myu-alarm/shared";

import { newNonce, postAdmin, signPayload } from "./common.ts";

const USAGE = "Usage: bun tools/send-stop.ts <session-id>";

const argv = process.argv.slice(2);
if (argv.length !== 1) {
  console.error(USAGE);
  process.exit(2);
}
const session = (argv[0] ?? "").trim().toUpperCase();
const nonce = newNonce();
const ts = Date.now();
const sig = signPayload(stopPayload({ session, nonce, ts }));
await postAdmin(`/sessions/${session}/stop`, { nonce, ts, sig });
