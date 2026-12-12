// Shared helpers for the みゅ-side admin CLIs (send-set / send-stop /
// send-delete / send-stop-push). Run with bun from apps/server:
//   bun tools/send-set.ts <hour> <minute>
//
// Secrets live directly under apps/server (.env, STOP_SECRET.txt) and
// are never printed.
import { createHmac, randomBytes } from "node:crypto";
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

export function readStopSecret(): string {
  return readFileSync(join(SERVER_ROOT, "STOP_SECRET.txt"), "utf8").trim();
}

export function hmacHex(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/** 6-digit stop code for a session (same algorithm as the app). */
export function stopCode(secret: string, session: string): string {
  const mac = createHmac("sha256", secret).update(session).digest();
  return String(mac.readUInt32BE(0) % 1_000_000).padStart(6, "0");
}

/** 16 hex chars, like Python's secrets.token_hex(8). */
export function newNonce(): string {
  return randomBytes(8).toString("hex");
}

/**
 * POST a JSON body to the myu-alarm server with the admin token and
 * print the response body. Exits non-zero on an HTTP error (the old
 * Python tools raised via urllib in that case).
 */
export async function postAdmin(path: string, body: unknown): Promise<void> {
  const env = readEnv();
  const adminToken = env["ADMIN_TOKEN"];
  if (!adminToken) throw new Error("ADMIN_TOKEN is not set in apps/server/.env");
  const base = env["PUBLIC_URL"] || "http://127.0.0.1:8787";
  // Never send the admin token over plaintext HTTP to a remote host.
  if (!base.startsWith("https://") && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(base)) {
    throw new Error("PUBLIC_URL must be https:// (http is only allowed for localhost)");
  }
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "myu-alarm-tools/1.0",
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${text}`);
    process.exit(1);
  }
  console.log(text);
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
