// myu-alarm remote-command server on Cloudflare Workers.
//
// Same API as local-server.ts (localhost version):
//   POST /sessions/:id/stop        (admin)  register signed stop code
//   GET  /sessions/:id/command     (device) long-poll for stop command
//   POST /sessions/:id/ack         (device)
//   POST /commands/set             (admin)  register signed set command
//   GET  /commands/set?since=...   (device) long-poll for set command
//   POST /commands/set/ack         (device)
//   GET  /healthz
//
// Why Durable Objects over KV: commands need strong consistency and
// immediate wakeup of long-polling waiters. KV is eventually consistent
// (up to ~60s), which would delay a stop command while the alarm rings.
// A single DO instance holds state in its storage and resolves waiters
// in memory the moment a command lands. Free plan covers this easily
// (resident polling is 1 req/min; ringing polls are 25s long-polls).
//
// Auth: ADMIN_TOKEN / DEVICE_TOKEN are Worker secrets. Commands
// themselves are HMAC-signed with STOP_SECRET (verified in the app),
// so a leaked URL alone cannot set or stop an alarm.
import {
  COMMAND_TTL_MS,
  MAX_COMMAND_QUEUE,
  MAX_LONG_POLL_SEC,
  SESSION_ID_PATTERN,
  STOP_CODE_PATTERN,
  type SetCommand,
  type StopCommand,
} from "@myu-alarm/shared";

export interface Env {
  ADMIN_TOKEN?: string;
  DEVICE_TOKEN?: string;
  MAILBOX: DurableObjectNamespace;
}

/**
 * A queued set command. Extra fields sent by the admin tool (e.g.
 * `type: "delete"`) are preserved verbatim and forwarded to the app,
 * so the index signature stays open.
 */
export interface StoredSetCommand extends SetCommand {
  createdAt: number;
  [key: string]: unknown;
}

export interface StoredStopCommand {
  code: string;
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

function tokenOk(req: Request, expected: string | undefined): boolean {
  const got = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!expected || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const body: unknown = await req.json().catch(() => ({}));
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

export class Mailbox {
  private readonly waiters = new Map<string, Set<() => void>>(); // key -> resolvers

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {}

  private wake(key: string): void {
    const set = this.waiters.get(key);
    if (set) {
      for (const r of [...set]) r();
      set.clear();
    }
  }

  private waitFor(key: string, ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const set = this.waiters.get(key) || new Set<() => void>();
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
      const { hour, minute, nonce, ts, sig } = body;
      if (!Number.isInteger(hour) || !Number.isInteger(minute) || !nonce || !ts || !sig) {
        return json(400, { error: "hour/minute/nonce/ts/sig required" });
      }
      const queue = await loadQueue(store);
      queue.push({ ...body, createdAt: Date.now() } as StoredSetCommand);
      await saveQueue(store, queue);
      this.wake("set-command");
      return json(200, { ok: true, nonce, queued: queue.length });
    }

    if (url.pathname === "/commands/set" && req.method === "GET") {
      const since = url.searchParams.get("since") || "";
      const waitSec = Math.min(
        MAX_LONG_POLL_SEC,
        Math.max(0, Number(url.searchParams.get("wait") || 25)),
      );
      const deadline = Date.now() + waitSec * 1000;
      let cmd = nextCommand(await loadQueue(store), since);
      while (!cmd && Date.now() < deadline) {
        await this.waitFor("set-command", deadline - Date.now());
        cmd = nextCommand(await loadQueue(store), since);
      }
      if (!cmd) return new Response(null, { status: 204 });
      const { createdAt: _createdAt, ...pub } = cmd;
      return json(200, pub);
    }

    if (url.pathname === "/commands/set/ack" && req.method === "POST") {
      const body = await readJsonBody(req);
      const queue = await loadQueue(store);
      const idx = queue.findIndex((cmd) => cmd.nonce === body.nonce);
      if (idx >= 0) await saveQueue(store, queue.slice(idx + 1));
      return json(200, { ok: true });
    }

    const m = url.pathname.match(/^\/sessions\/([^/]+)\/(stop|command|ack)$/);
    if (!m) return json(404, { error: "not found" });
    const sessionId = m[1] ?? "";
    const action = m[2] ?? "";
    if (!SESSION_ID_PATTERN.test(sessionId)) return json(400, { error: "bad session" });
    const key = `session:${sessionId}`;

    if (action === "stop" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (typeof body.code !== "string" || !STOP_CODE_PATTERN.test(body.code)) {
        return json(400, { error: "code must be 6 digits" });
      }
      const stored: StoredStopCommand = {
        code: body.code,
        createdAt: Date.now(),
        ackedAt: null,
      };
      await store.put(key, stored);
      this.wake(key);
      return json(200, { ok: true, session: sessionId });
    }

    if (action === "command" && req.method === "GET") {
      const waitSec = Math.min(
        MAX_LONG_POLL_SEC,
        Math.max(0, Number(url.searchParams.get("wait") || 25)),
      );
      const deadline = Date.now() + waitSec * 1000;
      let cmd = await store.get<StoredStopCommand>(key);
      while (!cmd && Date.now() < deadline) {
        await this.waitFor(key, deadline - Date.now());
        cmd = await store.get<StoredStopCommand>(key);
      }
      if (!cmd) return new Response(null, { status: 204 });
      const stop: StopCommand = { type: "stop", session: sessionId, code: cmd.code };
      return json(200, stop);
    }

    if (action === "ack" && req.method === "POST") {
      const cmd = await store.get<StoredStopCommand>(key);
      if (cmd) {
        cmd.ackedAt = Date.now();
        await store.put(key, cmd);
      }
      return json(200, { ok: true });
    }

    return json(405, { error: "method not allowed" });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return json(200, { ok: true });

    const isAdminRoute =
      (url.pathname === "/commands/set" && req.method === "POST") ||
      /^\/sessions\/[^/]+\/stop$/.test(url.pathname);
    const expected = isAdminRoute ? env.ADMIN_TOKEN : env.DEVICE_TOKEN;
    if (!tokenOk(req, expected)) return json(401, { error: "unauthorized" });

    const stub = env.MAILBOX.get(env.MAILBOX.idFromName("main"));
    return stub.fetch(req);
  },
};
