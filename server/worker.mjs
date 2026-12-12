// myu-alarm remote-command server on Cloudflare Workers.
//
// Same API as server.mjs (localhost version):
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

const SESSION_RE = /^[A-Z2-9]{6}$/;
const MAX_QUEUE = 50;
const COMMAND_TTL_MS = 10 * 60 * 1000; // matches app-side freshness check

async function loadQueue(store) {
  let queue = (await store.get("commands")) || null;
  if (!queue) {
    // Migrate the old single-slot command, if any.
    const legacy = await store.get("set-command");
    queue = legacy ? [legacy] : [];
    if (legacy) await store.delete("set-command");
  }
  const fresh = queue.filter((cmd) => Date.now() - (cmd.createdAt || 0) < COMMAND_TTL_MS);
  return fresh.slice(-MAX_QUEUE);
}

async function saveQueue(store, queue) {
  await store.put("commands", queue.slice(-MAX_QUEUE));
}

function nextCommand(queue, since) {
  if (queue.length === 0) return null;
  const idx = queue.findIndex((cmd) => cmd.nonce === since);
  if (idx >= 0) return queue[idx + 1] || null;
  return queue[0];
}
const MAX_WAIT_SEC = 25;

function tokenOk(req, expected) {
  const got = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!expected || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export class Mailbox {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.waiters = new Map(); // key -> Set<resolve>
  }

  wake(key) {
    const set = this.waiters.get(key);
    if (set) {
      for (const r of [...set]) r();
      set.clear();
    }
  }

  waitFor(key, ms) {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const set = this.waiters.get(key) || new Set();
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

  async fetch(req) {
    const url = new URL(req.url);
    const store = this.ctx.storage;

    // Alarm commands are a QUEUE, not a single slot: みゅ may set
    // 2:00 and 2:30 back to back, and neither may overwrite the
    // other before the resident poll picks them up. The app polls
    // with since=<last applied nonce> and acks each applied command;
    // ack removes everything up to that nonce.
    if (url.pathname === "/commands/set" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const { hour, minute, nonce, ts, sig } = body;
      if (!Number.isInteger(hour) || !Number.isInteger(minute) || !nonce || !ts || !sig) {
        return json(400, { error: "hour/minute/nonce/ts/sig required" });
      }
      const queue = await loadQueue(store);
      queue.push({ ...body, createdAt: Date.now() });
      await saveQueue(store, queue);
      this.wake("set-command");
      return json(200, { ok: true, nonce, queued: queue.length });
    }

    if (url.pathname === "/commands/set" && req.method === "GET") {
      const since = url.searchParams.get("since") || "";
      const waitSec = Math.min(
        MAX_WAIT_SEC,
        Math.max(0, Number(url.searchParams.get("wait") || 25)),
      );
      const deadline = Date.now() + waitSec * 1000;
      let cmd = nextCommand(await loadQueue(store), since);
      while (!cmd && Date.now() < deadline) {
        await this.waitFor("set-command", deadline - Date.now());
        cmd = nextCommand(await loadQueue(store), since);
      }
      if (!cmd) return new Response(null, { status: 204 });
      const { createdAt: _c, ...pub } = cmd;
      return json(200, pub);
    }

    if (url.pathname === "/commands/set/ack" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const queue = await loadQueue(store);
      const idx = queue.findIndex((cmd) => cmd.nonce === body.nonce);
      if (idx >= 0) await saveQueue(store, queue.slice(idx + 1));
      return json(200, { ok: true });
    }

    const m = url.pathname.match(/^\/sessions\/([^/]+)\/(stop|command|ack)$/);
    if (!m) return json(404, { error: "not found" });
    const [, sessionId, action] = m;
    if (!SESSION_RE.test(sessionId)) return json(400, { error: "bad session" });
    const key = `session:${sessionId}`;

    if (action === "stop" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      if (typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
        return json(400, { error: "code must be 6 digits" });
      }
      await store.put(key, { code: body.code, createdAt: Date.now(), ackedAt: null });
      this.wake(key);
      return json(200, { ok: true, session: sessionId });
    }

    if (action === "command" && req.method === "GET") {
      const waitSec = Math.min(
        MAX_WAIT_SEC,
        Math.max(0, Number(url.searchParams.get("wait") || 25)),
      );
      const deadline = Date.now() + waitSec * 1000;
      let cmd = await store.get(key);
      while (!cmd && Date.now() < deadline) {
        await this.waitFor(key, deadline - Date.now());
        cmd = await store.get(key);
      }
      if (!cmd) return new Response(null, { status: 204 });
      return json(200, { type: "stop", session: sessionId, code: cmd.code });
    }

    if (action === "ack" && req.method === "POST") {
      const cmd = await store.get(key);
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
  async fetch(req, env) {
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
