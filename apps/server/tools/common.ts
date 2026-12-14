// Shared helpers for the みゅ-side admin CLIs (send-set / send-stop /
// send-delete / send-confirm-awake / generate-signing-key). Run with
// bun from apps/server:
//   bun tools/send-set.ts <hour> <minute>
//
// Secrets live directly under apps/server (.env, .signing-key.pem) and
// are never printed.
import { createSign, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** apps/server/ — parent of tools/. */
export const SERVER_ROOT = fileURLToPath(new URL("../", import.meta.url));

/** Parse apps/server/.env the same way the old Python tools did. */
export function readEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(join(SERVER_ROOT, ".env"), "utf8").split("\n")) {
    const idx = line.indexOf("=");
    if (idx >= 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

/**
 * Sign a canonical command payload with the ECDSA P-256 private key.
 * The app verifies with the embedded public key only; the private key
 * never leaves this machine. Signature is DER, base64url.
 */
export function signPayload(payload: string): string {
  const pem = readFileSync(join(SERVER_ROOT, ".signing-key.pem"), "utf8");
  return createSign("SHA256").update(payload).sign(pem).toString("base64url");
}

/** 16 hex chars, like Python's secrets.token_hex(8). */
export function newNonce(): string {
  return randomBytes(8).toString("hex");
}

function adminBase(): { base: string; adminToken: string } {
  const env = readEnv();
  const adminToken = env["ADMIN_TOKEN"];
  if (!adminToken) throw new Error("ADMIN_TOKEN is not set in apps/server/.env");
  const base = env["PUBLIC_URL"] || "http://127.0.0.1:8787";
  // Never send the admin token over plaintext HTTP to a remote host.
  if (!base.startsWith("https://") && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(base)) {
    throw new Error("PUBLIC_URL must be https:// (http is only allowed for localhost)");
  }
  return { base, adminToken };
}

async function adminRequest(
  method: string,
  path: string,
  body: unknown,
  timeoutMs: number,
): Promise<{ status: number; text: string }> {
  const { base, adminToken } = adminBase();
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "myu-alarm-tools/1.0",
      Authorization: `Bearer ${adminToken}`,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: res.status, text: await res.text() };
}

/**
 * POST a JSON body to the myu-alarm server with the admin token and
 * print the response body. Exits non-zero on an HTTP error (the old
 * Python tools raised via urllib in that case).
 */
export async function postAdmin(path: string, body: unknown): Promise<void> {
  const { status, text } = await adminRequest("POST", path, body, 15_000);
  if (status < 200 || status >= 300) {
    console.error(`HTTP ${status}: ${text}`);
    process.exit(1);
  }
  console.log(text);
}

/**
 * POST a command, then wait for the app's ack report (applied count +
 * remaining records) and print it. "Queued" alone must never be
 * reported as applied: a delete during a guard re-ring applies to 0
 * records (2026-12-14). Returns true when the ack arrived within
 * waitSec (applied may still be 0 — read the printed report), false
 * on timeout (command may still land within its 10-minute TTL).
 * waitSec <= 0 skips waiting and returns true after queueing.
 */
export async function postAdminAndWaitAck(
  path: string,
  body: unknown,
  nonce: string,
  waitSec: number,
): Promise<boolean> {
  await postAdmin(path, body);
  if (waitSec <= 0) return true;
  const deadline = Date.now() + waitSec * 1000;
  for (;;) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    const wait = Math.min(25, Math.ceil(remainingMs / 1000));
    try {
      const { status, text } = await adminRequest(
        "GET",
        `/commands/ack/${nonce}?wait=${wait}`,
        undefined,
        wait * 1000 + 10_000,
      );
      if (status === 200) {
        console.log(text);
        return true;
      }
      if (status !== 404) {
        console.error(`ack check HTTP ${status}: ${text}`);
        return false;
      }
      // 404 = pending; the server held the long-poll, so loop.
    } catch (e) {
      console.error(`ack check failed: ${e instanceof Error ? e.message : "unknown"}`);
      return false;
    }
  }
  console.log(JSON.stringify({ ok: false, status: "pending", nonce, waitedSec: waitSec }));
  return false;
}

export interface ParsedArgs {
  positionals: string[];
  /** --name value / --name=value options; boolean flags map to true. */
  options: Map<string, string | true>;
}

/**
 * Minimal argparse-compatible-enough parser: positional args plus
 * `--flag`, `--opt value`, and `--opt=value`. Unknown options and
 * missing values are usage errors (exit 2, like argparse).
 */
export function parseArgs(
  argv: string[],
  spec: { flags?: string[]; options?: string[] },
  usage: string,
): ParsedArgs {
  const flags = new Set(spec.flags ?? []);
  const options = new Set(spec.options ?? []);
  const positionals: string[] = [];
  const parsed = new Map<string, string | true>();
  const fail = (message: string): never => {
    console.error(message);
    console.error(usage);
    process.exit(2);
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "-h" || arg === "--help") {
      console.log(usage);
      process.exit(0);
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
      if (flags.has(name)) {
        if (eq >= 0) fail(`option --${name} takes no value`);
        parsed.set(name, true);
      } else if (options.has(name)) {
        const value = eq >= 0 ? arg.slice(eq + 1) : argv[++i];
        if (value === undefined) {
          fail(`option --${name} requires a value`);
        } else {
          parsed.set(name, value);
        }
      } else {
        fail(`unknown option: --${name}`);
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, options: parsed };
}

/**
 * Ack wait seconds from --wait <sec> / --no-wait (default 30).
 * Tools exit non-zero when the ack does not arrive in time, so a
 * caller can never mistake "queued" for "applied".
 */
export function ackWaitSec(options: Map<string, string | true>, usage: string): number {
  if (options.has("no-wait")) return 0;
  const sec = intArg(options.get("wait") ?? "30", "--wait", usage);
  if (sec < 0 || sec > 600) {
    console.error("argument --wait: must be 0..600");
    console.error(usage);
    process.exit(2);
  }
  return sec;
}

/** Parse an integer CLI argument or exit 2 like argparse type=int. */
export function intArg(value: string | true | undefined, name: string, usage: string): number {
  const n = typeof value === "string" && /^[+-]?\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isInteger(n)) {
    console.error(`argument ${name}: invalid int value: '${String(value)}'`);
    console.error(usage);
    process.exit(2);
  }
  return n;
}
