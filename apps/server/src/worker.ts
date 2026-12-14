// myu-alarm remote-command server on Cloudflare Workers.
//
// Same API as local-server.ts (localhost version):
//   POST /sessions/:id/stop        (admin)  register signed stop command
//   GET  /sessions/:id/command     (device) long-poll for stop command
//   POST /sessions/:id/ack         (device)
//   POST /commands/set             (admin)  register signed set command
//   GET  /commands/set?since=...   (device) long-poll for set command
//   POST /commands/set/ack         (device) ack + applied/remaining report
//   GET  /commands/ack/:nonce      (admin)  long-poll for the ack report
//   GET  /healthz                  (public)
//
// The ack report exists because "queued" is not "applied": a
// delete-by-time during a guard re-ring applies to 0 records, and
// without the applied count that looked like success (2026-12-14,
// guard kept ringing after みゅ said "deleted"). The app now reports
// applied + remaining records; the admin CLI waits for that report
// before claiming anything. See docs/adr-0003-guard-remote-exit.md.
//
// Why Durable Objects over KV: commands need strong consistency and
// immediate wakeup of long-polling waiters. KV is eventually consistent
// (up to ~60s), which would delay a stop command while the alarm rings.
// A single DO instance holds state in its storage and resolves waiters
// in memory the moment a command lands. Free plan covers this easily
// (resident polling is 1 req/min; ringing polls are 25s long-polls).
//
// Auth: ADMIN_TOKEN / DEVICE_TOKEN are Worker secrets. Commands
// themselves are ECDSA-signed (private key on みゅ's machine only,
// verified in the app against the embedded public key),
// so a leaked URL alone cannot set or stop an alarm. See
// docs/security-audit-2026-12-13.md for the threat model.
import {
  ACK_RESULT_TTL_MS,
  COMMAND_TTL_MS,
  MAX_COMMAND_QUEUE,
  MAX_LONG_POLL_SEC,
  MAX_REQUEST_BODY_BYTES,
  NONCE_PATTERN,
  SESSION_ID_PATTERN,
  sanitizeAckResult,
  sanitizeStopCommand,
  STOP_COMMAND_TTL_MS,
  sanitizeSetCommand,
  type AckResult,
  type SetCommand,
  type StopCommand,
} from "@myu-alarm/shared";

export interface Env {
  ADMIN_TOKEN?: string;
  DEVICE_TOKEN?: string;
  MAILBOX: DurableObjectNamespace;
  /** Workers rate-limiting binding (wrangler.jsonc). Optional so local
   * tests / older deploys without the binding still run. */
  RATE_LIMITER?: RateLimit;
}

/** A queued set command (known fields only; see sanitizeSetCommand). */
export interface StoredSetCommand extends SetCommand {
  createdAt: number;
  [key: string]: unknown;
}

export interface StoredStopCommand {
  nonce: string;
  ts: number;
  sig: string;
  createdAt: number;
  ackedAt: number | null;
}

async function loadQueue(store: DurableObjectStorage): Promise<StoredSetCommand[]> {
  let queue = (await store.get<StoredSetCommand[]>("commands")) || null;
  if (!queue) {
    // Migrate the old single-slot command, if any.
    const legacy = await store.get<StoredSetCommand>("set-command");
    queue = legacy ? [legacy] : [];
    if (legacy) await store.delete("set-command");
  }
  const fresh = queue.filter((cmd) => Date.now() - (cmd.createdAt || 0) < COMMAND_TTL_MS);
  return fresh.slice(-MAX_COMMAND_QUEUE);
}

async function saveQueue(store: DurableObjectStorage, queue: StoredSetCommand[]): Promise<void> {
  await store.put("commands", queue.slice(-MAX_COMMAND_QUEUE));
}

function nextCommand(queue: StoredSetCommand[], since: string): StoredSetCommand | null {
  if (queue.length === 0) return null;
  const idx = queue.findIndex((cmd) => cmd.nonce === since);
  if (idx >= 0) return queue[idx + 1] ?? null;
  return queue[0] ?? null;
}

/**
 * Constant-time token check. Both sides are hashed to a fixed size
 * first so neither length nor content leaks through timing
 * (workers-best-practices: never compare secrets with ===).
 */
async function tokenOk(req: Request, expected: string | undefined): Promise<boolean> {
  if (!expected) return false;
  const got = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const enc = new TextEncoder();
  const [gotHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(got)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  const a = new Uint8Array(gotHash);
  const b = new Uint8Array(expectedHash);
  // crypto.subtle.timingSafeEqual exists on Workers but not in the
  // bun test runtime; the XOR loop over fixed-size hashes is the
  // same constant-time shape.
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...SECURITY_HEADERS },
  });
}

function noContent(): Response {
  return new Response(null, { status: 204, headers: SECURITY_HEADERS });
}

/**
 * Read a JSON body with a hard size cap (commands are tiny; buffering
 * an unbounded body can exhaust Worker memory). Returns null when the
 * body is too large, {} when it is missing/not a JSON object.
 */
async function readJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > MAX_REQUEST_BODY_BYTES) return null;
  if (!req.body) return {};
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_REQUEST_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buf.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(buf));
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function parseWaitSec(url: URL): number {
  const raw = Number(url.searchParams.get("wait") || 25);
  if (!Number.isFinite(raw)) return 0;
  return Math.min(MAX_LONG_POLL_SEC, Math.max(0, raw));
}

/** Long-poll waiters per key; legit clients hold at most a couple. */
const MAX_WAITERS_PER_KEY = 16;

export class Mailbox {
  private readonly waiters = new Map<string, Set<() => void>>(); // key -> resolvers
  private mutationChain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {}

  /**
   * Serialize read-modify-write mutations. The DO is single-threaded
   * but awaits interleave: two concurrent POSTs could both load the
   * queue, append, and save, silently dropping one command.
   */
  private mutate<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutationChain.then(fn, fn);
    this.mutationChain = run.catch(() => {});
    return run;
  }

  private wake(key: string): void {
    const set = this.waiters.get(key);
    if (set) {
      for (const r of [...set]) r();
      set.clear();
    }
  }

  private waitFor(key: string, ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    const existing = this.waiters.get(key);
    if (existing && existing.size >= MAX_WAITERS_PER_KEY) return Promise.resolve();
    return new Promise((resolve) => {
      const set = existing || new Set<() => void>();
      this.waiters.set(key, set);
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      set.add(done);
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const store = this.ctx.storage;

    // Alarm commands are a QUEUE, not a single slot: みゅ may set
    // 2:00 and 2:30 back to back, and neither may overwrite the
    // other before the resident poll picks them up. The app polls
    // with since=<last applied nonce> and acks each applied command;
    // ack removes everything up to that nonce.
    if (url.pathname === "/commands/set" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (body === null) return json(413, { error: "body too large" });
      const cmd = sanitizeSetCommand(body);
      if (!cmd) return json(400, { error: "invalid command" });
      return this.mutate(async () => {
        const queue = await loadQueue(store);
        // Idempotent re-post of the same nonce: queueing it twice
        // would break since/ack semantics (first match wins).
        if (queue.some((queued) => queued.nonce === cmd.nonce)) {
          return json(200, { ok: true, nonce: cmd.nonce, queued: queue.length, duplicate: true });
        }
        queue.push({ ...cmd, createdAt: Date.now() } as StoredSetCommand);
        await saveQueue(store, queue);
        this.wake("set-command");
        return json(200, { ok: true, nonce: cmd.nonce, queued: queue.length });
      });
    }

    if (url.pathname === "/commands/set" && req.method === "GET") {
      const since = (url.searchParams.get("since") || "").slice(0, 128);
      const deadline = Date.now() + parseWaitSec(url) * 1000;
      let cmd = nextCommand(await loadQueue(store), since);
      while (!cmd && Date.now() < deadline) {
        await this.waitFor("set-command", deadline - Date.now());
        cmd = nextCommand(await loadQueue(store), since);
      }
      if (!cmd) return noContent();
      const { createdAt: _createdAt, ...pub } = cmd;
      return json(200, pub);
    }

    if (url.pathname === "/commands/set/ack" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (body === null) return json(413, { error: "body too large" });
      return this.mutate(async () => {
        const queue = await loadQueue(store);
        const idx = queue.findIndex((cmd) => cmd.nonce === body.nonce);
        if (idx >= 0) await saveQueue(store, queue.slice(idx + 1));
        const ack = sanitizeAckResult(body);
        if (ack) await this.storeAck(store, { ...ack, ackedAt: Date.now() });
        return json(200, { ok: true });
      });
    }

    // Admin read-back of the app's ack report (applied + remaining).
    // Long-polls like the device routes so the CLI can wait for the
    // report instead of guessing from "queued".
    const ackMatch = url.pathname.match(/^\/commands\/ack\/([^/]+)$/);
    if (ackMatch && req.method === "GET") {
      const nonce = ackMatch[1] ?? "";
      if (!NONCE_PATTERN.test(nonce)) return json(400, { error: "bad nonce" });
      const deadline = Date.now() + parseWaitSec(url) * 1000;
      let ack = await this.freshAck(store, nonce);
      while (!ack && Date.now() < deadline) {
        await this.waitFor(`ack:${nonce}`, deadline - Date.now());
        ack = await this.freshAck(store, nonce);
      }
      if (!ack) return json(404, { ok: false, status: "pending", nonce });
      return json(200, { ok: true, status: "acked", ...ack });
    }

    const m = url.pathname.match(/^\/sessions\/([^/]+)\/(stop|command|ack)$/);
    if (!m) return json(404, { error: "not found" });
    const sessionId = m[1] ?? "";
    const action = m[2] ?? "";
    if (!SESSION_ID_PATTERN.test(sessionId)) return json(400, { error: "bad session" });
    const key = `session:${sessionId}`;

    if (action === "stop" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (body === null) return json(413, { error: "body too large" });
      const stop = sanitizeStopCommand(body);
      if (!stop) return json(400, { error: "invalid stop command" });
      return this.mutate(async () => {
        await this.pruneSessions(store);
        const stored: StoredStopCommand = {
          ...stop,
          createdAt: Date.now(),
          ackedAt: null,
        };
        await store.put(key, stored);
        this.wake(key);
        return json(200, { ok: true, session: sessionId });
      });
    }

    if (action === "command" && req.method === "GET") {
      const deadline = Date.now() + parseWaitSec(url) * 1000;
      let cmd = await this.freshStop(store, key);
      while (!cmd && Date.now() < deadline) {
        await this.waitFor(key, deadline - Date.now());
        cmd = await this.freshStop(store, key);
      }
      if (!cmd) return noContent();
      const stop: StopCommand = { type: "stop", session: sessionId, nonce: cmd.nonce, ts: cmd.ts, sig: cmd.sig };
      return json(200, stop);
    }

    if (action === "ack" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (body === null) return json(413, { error: "body too large" });
      // Delete on ack: a stop command must not stay replayable (or even
      // stored) after the app has applied it. The ack report itself
      // (applied + remaining) is kept under the command nonce so the
      // admin CLI can confirm the stop actually landed.
      return this.mutate(async () => {
        const stored = await store.get<StoredStopCommand>(key);
        await store.delete(key);
        const nonce = typeof body.nonce === "string" ? body.nonce : stored?.nonce;
        const ack = nonce ? sanitizeAckResult({ ...body, nonce }) : null;
        if (ack) await this.storeAck(store, { ...ack, ackedAt: Date.now() });
        return json(200, { ok: true });
      });
    }

    return json(405, { error: "method not allowed" });
  }

  /** Stop command if present and within TTL; expired ones are deleted. */
  private async freshStop(
    store: DurableObjectStorage,
    key: string,
  ): Promise<StoredStopCommand | undefined> {
    const cmd = await store.get<StoredStopCommand>(key);
    if (!cmd) return undefined;
    if (Date.now() - (cmd.createdAt || 0) >= STOP_COMMAND_TTL_MS) {
      await store.delete(key);
      return undefined;
    }
    return cmd;
  }

  /** Store an ack report and wake any admin CLI waiting on it. */
  private async storeAck(store: DurableObjectStorage, ack: AckResult): Promise<void> {
    await this.pruneAcks(store);
    await store.put(`ack:${ack.nonce}`, ack);
    this.wake(`ack:${ack.nonce}`);
  }

  /** Ack report if present and within TTL; expired ones are deleted. */
  private async freshAck(
    store: DurableObjectStorage,
    nonce: string,
  ): Promise<AckResult | undefined> {
    const ack = await store.get<AckResult>(`ack:${nonce}`);
    if (!ack) return undefined;
    if (Date.now() - (ack.ackedAt || 0) >= ACK_RESULT_TTL_MS) {
      await store.delete(`ack:${nonce}`);
      return undefined;
    }
    return ack;
  }

  /** Bound ack storage: drop reports older than the TTL. */
  private async pruneAcks(store: DurableObjectStorage): Promise<void> {
    const acks = await store.list<AckResult>({ prefix: "ack:" });
    const cutoff = Date.now() - ACK_RESULT_TTL_MS;
    for (const [key, ack] of acks) {
      if ((ack?.ackedAt || 0) < cutoff) await store.delete(key);
    }
  }

  /** Bound session storage: drop stop records older than the TTL. */
  private async pruneSessions(store: DurableObjectStorage): Promise<void> {
    const sessions = await store.list<StoredStopCommand>({ prefix: "session:" });
    const cutoff = Date.now() - STOP_COMMAND_TTL_MS;
    for (const [key, cmd] of sessions) {
      if ((cmd?.createdAt || 0) < cutoff) await store.delete(key);
    }
  }
}

/**
 * Best-effort failed-auth throttle, per isolate. This only slows
 * online token guessing from one IP (tokens are 192-bit, so guessing
 * is already infeasible); it does not stop quota exhaustion by a
 * flood, which needs a Workers rate-limiting binding / WAF rule
 * (see the audit doc). Successful requests are never counted, so
 * the resident long-poll is unaffected.
 */
const AUTH_FAILURE_LIMIT = 60;
const AUTH_FAILURE_WINDOW_MS = 60_000;
const authFailures = new Map<string, { count: number; resetAt: number }>();

function authThrottled(req: Request): boolean {
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  const entry = authFailures.get(ip);
  return !!entry && entry.resetAt > Date.now() && entry.count >= AUTH_FAILURE_LIMIT;
}

function noteAuthFailure(req: Request): void {
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  const now = Date.now();
  const entry = authFailures.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (authFailures.size > 4096) authFailures.clear();
    authFailures.set(ip, { count: 1, resetAt: now + AUTH_FAILURE_WINDOW_MS });
  } else {
    entry.count++;
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(req.url);
      if (env.RATE_LIMITER) {
        const { success } = await env.RATE_LIMITER.limit({
          key: req.headers.get("cf-connecting-ip") || "unknown",
        });
        if (!success) return json(429, { error: "too many requests" });
      }
      if (url.pathname === "/healthz") {
        if (req.method !== "GET" && req.method !== "HEAD") {
          return json(405, { error: "method not allowed" });
        }
        return json(200, { ok: true });
      }

      if (authThrottled(req)) return json(429, { error: "too many requests" });

      const isAdminRoute =
        (url.pathname === "/commands/set" && req.method === "POST") ||
        (url.pathname.startsWith("/commands/ack/") && req.method === "GET") ||
        (req.method === "POST" && /^\/sessions\/[^/]+\/stop$/.test(url.pathname));
      const expected = isAdminRoute ? env.ADMIN_TOKEN : env.DEVICE_TOKEN;
      if (!(await tokenOk(req, expected))) {
        noteAuthFailure(req);
        return json(401, { error: "unauthorized" });
      }

      // Instance name is versioned on purpose: a Durable Object
      // instance keeps running the code it was created with, and the
      // resident long-poll keeps this instance permanently busy, so
      // a deploy alone never rolls the DO code (verified 2026-12-14:
      // entry worker updated, Mailbox still answered old routes).
      // Bumping the suffix creates a fresh instance on the new code.
      // State left behind is bounded: the command queue (10-min TTL,
      // normally drained within ~1s; the CLI ack wait surfaces a
      // loss as pending), stop records (only while ringing), and
      // ack reports. Bump again on the next Mailbox code change.
      const stub = env.MAILBOX.get(env.MAILBOX.idFromName("main-v2"));
      return await stub.fetch(req);
    } catch (error) {
      // Generic response; details go to Workers Logs only, never to
      // the client (and never include headers/tokens).
      console.error(
        JSON.stringify({
          message: "unhandled error",
          error: error instanceof Error ? error.message : "unknown",
          path: new URL(req.url).pathname,
        }),
      );
      return json(500, { error: "internal" });
    }
  },
};
