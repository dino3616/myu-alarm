#!/usr/bin/env bun
// Post a signed remote-stop command to the myu-alarm server (Cloudflare Workers).
//
// Usage: bun tools/send-stop.ts <session-id>
// Reads STOP_SECRET.txt and .env (ADMIN_TOKEN) from apps/server. Secret
// values are never printed. The app long-polls the server and verifies
// the code.
import { postAdmin, readStopSecret, stopCode } from "./common.ts";

const USAGE = "Usage: bun tools/send-stop.ts <session-id>";

const argv = process.argv.slice(2);
if (argv.length !== 1) {
  console.error(USAGE);
  process.exit(2);
}
const session = (argv[0] ?? "").trim().toUpperCase();
const secret = readStopSecret();
const code = stopCode(secret, session);
await postAdmin(`/sessions/${session}/stop`, { code });
