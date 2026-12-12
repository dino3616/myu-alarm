// myu-alarm remote-stop server: HTTPS long-polling, no Firebase.
//
// The app long-polls while ringing; みゅ posts a signed stop command after
// judging the wake-up photo. The command carries the existing HMAC stop
// code, so even if the URL leaks, a third party cannot stop the alarm
// (they don't hold STOP_SECRET). Tokens below only gate spam/DoS.
//
// Env:
//   PORT              listen port (default 8787, localhost only)
//   ADMIN_TOKEN       required for POST /sessions/:id/stop (みゅ side)
//   DEVICE_TOKEN      required for GET command / POST ack (app side)
//   STATE_FILE        JSON persistence (default ./state.json)
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";

const PORT = Number(process.env.PORT || 8787);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const DEVICE_TOKEN = process.env.DEVICE_TOKEN || "";
const STATE_FILE = process.env.STATE_FILE || new URL("./state.json", import.meta.url).pathname;

if (!ADMIN_TOKEN || !DEVICE_TOKEN) {
  console.error("ADMIN_TOKEN and DEVICE_TOKEN are required");
  process.exit(1);
}

// sessionId -> { code, createdAt, ackedAt }; plus __set__ latest set command
let commands = {};
if (existsSync(STATE_FILE)) {
  try {
    commands = JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    commands = {};
  }
}
const waiters = new Map(); // sessionId -> Set<resolve>

function persist() {
  try {
    writeFileSync(STATE_FILE, JSON.stringify(commands), { mode: 0o600 });
  } catch (e) {
    console.error("persist failed", e.message);
  }
}

function tokenOk(req, expected) {
  const got = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!got || got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(data);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

const SESSION_RE = /^[A-Z2-9]{6}$/;

function loadQueue() {
  let queue = commands["commands"];
  if (!Array.isArray(queue)) {
    const legacy = commands["set-command"];
    queue = legacy ? [legacy] : [];
    delete commands["set-command"];
  }
  const cutoff = Date.now() - 10 * 60 * 1000;
  return queue.filter((cmd) => (cmd.createdAt || 0) >= cutoff).slice(-50);
}

function nextCommand(queue, since) {
  if (queue.length === 0) return null;
  const idx = queue.findIndex((cmd) => cmd.nonce === since);
  if (idx >= 0) return queue[idx + 1] || null;
  return queue[0];
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/healthz") return json(res, 200, { ok: true });

    // Alarm commands are a QUEUE (same as worker.mjs): back-to-back
    // sets must not overwrite each other before the resident poll.
    if (url.pathname === "/commands/set" && req.method === "POST") {
      if (!tokenOk(req, ADMIN_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = await readBody(req);
      const { hour, minute, nonce, ts, sig } = body;
      if (!Number.isInteger(hour) || !Number.isInteger(minute) || !nonce || !ts || !sig) {
        return json(res, 400, { error: "hour/minute/nonce/ts/sig required" });
      }
      const queue = loadQueue();
      queue.push({ ...body, createdAt: Date.now() });
      commands["commands"] = queue.slice(-50);
      persist();
      const set = waiters.get("set-command");
      if (set) {
        for (const r of set) r();
        set.clear();
      }
      return json(res, 200, { ok: true, nonce, queued: commands["commands"].length });
    }
    if (url.pathname === "/commands/set" && req.method === "GET") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const since = url.searchParams.get("since") || "";
      const waitSec = Math.min(30, Math.max(0, Number(url.searchParams.get("wait") || 25)));
      const deadline = Date.now() + waitSec * 1000;
      let cmd = nextCommand(loadQueue(), since);
      while (!cmd && Date.now() < deadline) {
        await new Promise((resolve) => {
          const set = waiters.get("set-command") || new Set();
          waiters.set("set-command", set);
          const done = () => {
            clearTimeout(timer);
            set.delete(done);
            resolve();
          };
          const timer = setTimeout(done, deadline - Date.now());
          set.add(done);
          req.on("close", done);
        });
        cmd = nextCommand(loadQueue(), since);
      }
      if (!cmd) {
        res.writeHead(204);
        return res.end();
      }
      const { createdAt: _c, ...pub } = cmd;
      return json(res, 200, pub);
    }
    if (url.pathname === "/commands/set/ack" && req.method === "POST") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = await readBody(req).catch(() => ({}));
      const queue = loadQueue();
      const idx = queue.findIndex((cmd) => cmd.nonce === body.nonce);
      if (idx >= 0) {
        commands["commands"] = queue.slice(idx + 1);
        persist();
      }
      return json(res, 200, { ok: true });
    }

    const m = url.pathname.match(/^\/sessions\/([^/]+)\/(stop|command|ack)$/);
    if (!m) return json(res, 404, { error: "not found" });
    const [, sessionId, action] = m;
    if (!SESSION_RE.test(sessionId)) return json(res, 400, { error: "bad session" });

    if (action === "stop" && req.method === "POST") {
      if (!tokenOk(req, ADMIN_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = await readBody(req);
      if (typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
        return json(res, 400, { error: "code must be 6 digits" });
      }
      commands[sessionId] = { code: body.code, createdAt: Date.now(), ackedAt: null };
      persist();
      const set = waiters.get(sessionId);
      if (set) {
        for (const resolve of set) resolve();
        set.clear();
      }
      return json(res, 200, { ok: true, session: sessionId });
    }

    if (action === "command" && req.method === "GET") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const waitSec = Math.min(30, Math.max(0, Number(url.searchParams.get("wait") || 25)));
      const deadline = Date.now() + waitSec * 1000;
      while (!commands[sessionId] && Date.now() < deadline) {
        await new Promise((resolve) => {
          const set = waiters.get(sessionId) || new Set();
          waiters.set(sessionId, set);
          const done = () => {
            clearTimeout(timer);
            set.delete(done);
            resolve();
          };
          const timer = setTimeout(done, deadline - Date.now());
          set.add(done);
          req.on("close", done);
        });
      }
      const cmd = commands[sessionId];
      if (!cmd) {
        res.writeHead(204);
        return res.end();
      }
      return json(res, 200, { type: "stop", session: sessionId, code: cmd.code });
    }

    if (action === "ack" && req.method === "POST") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      if (commands[sessionId]) {
        commands[sessionId].ackedAt = Date.now();
        // Keep the record briefly for debugging, then it can be pruned.
        persist();
      }
      return json(res, 200, { ok: true });
    }

    return json(res, 405, { error: "method not allowed" });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: "internal" });
  }
});

// Prune commands older than 24h.
setInterval(() => {
  const cutoff = Date.now() - 24 * 3600 * 1000;
  let changed = false;
  for (const [k, v] of Object.entries(commands)) {
    if (!Array.isArray(v) && v.createdAt < cutoff) {
      delete commands[k];
      changed = true;
    }
  }
  if (changed) persist();
}, 3600 * 1000).unref();

server.listen(PORT, "127.0.0.1", () => {
  console.log(`myu-alarm server listening on 127.0.0.1:${PORT}`);
});
