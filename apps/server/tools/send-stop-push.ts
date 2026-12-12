#!/usr/bin/env bun
// Send a remote-stop push to myu-alarm via the Expo Push API.
//
// LEGACY: the current stop path is the server long-poll (send-stop.ts);
// this Expo Push variant is kept (TypeScript port of the old Python
// tool) only as a fallback for builds that still listen for pushes.
//
// Usage:
//   bun tools/send-stop-push.ts <session-id> [--token ExponentPushToken[...]]
//
// The push token is read from --token, else from push-token.txt under
// apps/server (legacy location: the repo root; both gitignored). The
// stop code is derived from STOP_SECRET.txt (HMAC-SHA256, same
// algorithm as the app) and never printed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs, readStopSecret, SERVER_ROOT, stopCode } from "./common.ts";

const USAGE = "Usage: bun tools/send-stop-push.ts <session-id> [--token ExponentPushToken[...]]";

const { positionals, options } = parseArgs(process.argv.slice(2), { options: ["token"] }, USAGE);
if (positionals.length !== 1) {
  console.error(USAGE);
  process.exit(2);
}
const session = positionals[0] ?? "";

const secret = readStopSecret();
let token = typeof options.get("token") === "string" ? (options.get("token") as string) : "";
if (!token) {
  const candidates = [
    join(SERVER_ROOT, "push-token.txt"),
    join(SERVER_ROOT, "..", "..", "push-token.txt"), // legacy repo-root location
  ];
  const tokenFile = candidates.find((path) => existsSync(path));
  if (!tokenFile) {
    console.error("push token not found: pass --token or save it to push-token.txt");
    process.exit(1);
  }
  token = readFileSync(tokenFile, "utf8").trim();
}

const payload = {
  to: token,
  title: "みゅアラーム",
  body: "起床証明合格。止めるね。",
  data: { type: "stop", session, code: stopCode(secret, session) },
  priority: "high",
};
const res = await fetch("https://exp.host/--/api/v2/push/send", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
  signal: AbortSignal.timeout(30_000),
});
const body: unknown = await res.json();
console.log(JSON.stringify(body));
