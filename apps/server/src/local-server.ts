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
//   STATE_FILE        JSON persistence (default ../state.json, i.e.
//                     apps/server/state.json when run from src/)
//
// Run with bun: `bun run src/local-server.ts` (see start.sh).
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import {
  COMMAND_TTL_MS,
  MAX_COMMAND_QUEUE,
  MAX_LONG_POLL_SEC,
  SESSION_ID_PATTERN,
  STOP_CODE_PATTERN,
  type SetCommand,
  type StopCommand,
} from "@myu-alarm/shared";

const PORT = Number(process.env.PORT || 8787);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const DEVICE_TOKEN = process.env.DEVICE_TOKEN || "";
const STATE_FILE =
  process.env.STATE_FILE || new URL("../state.json", import.meta.url).pathname;

if (!ADMIN_TOKEN || !DEVICE_TOKEN) {
  console.error("ADMIN_TOKEN and DEVICE_TOKEN are required");
  process.exit(1);
}

/** Queued set command; extra admin-tool fields are forwarded verbatim. */
interface StoredSetCommand extends SetCommand {
  createdAt: number;
  [key: string]: unknown;
}

interface StoredStopCommand {
  code: string;
  createdAt: number;
  ackedAt: number | null;
}

/**
 * Persisted state: sessionId -> stop command, plus the set-command
 * queue under "commands" (legacy single slot under "set-command").
 */
type State = {
  commands?: StoredSetCommand[];
  "set-command"?: StoredSetCommand;
} & Record<string, StoredStopCommand | StoredSetCommand[] | StoredSetCommand | undefined>;

let commands: State = {};
if (existsSync(STATE_FILE)) {
  try {
    commands = JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
  } catch {
    commands = {};
  }
}
const waiters = new Map<string, Set<() => void>>(); // key -> resolvers

function persist(): void {
  try {
    writeFileSync(STATE_FILE, JSON.stringify(commands), { mode: 0o600 });
  } catch (e) {
    console.error("persist failed", e instanceof Error ? e.message : e);
  }
}

function tokenOk(req: IncomingMessage, expected: string): boolean {
  const got = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!got || got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(data);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function loadQueue(): StoredSetCommand[] {
  let queue = commands["commands"];
  if (!Array.isArray(queue)) {
    const legacy = commands["set-command"];
    queue = legacy ? [legacy as StoredSetCommand] : [];
    delete commands["set-command"];
  }
  const cutoff = Date.now() - COMMAND_TTL_MS;
  return queue.filter((cmd) => (cmd.createdAt || 0) >= cutoff).slice(-MAX_COMMAND_QUEUE);
}

function nextCommand(queue: StoredSetCommand[], since: string): StoredSetCommand | null {
  if (queue.length === 0) return null;
  const idx = queue.findIndex((cmd) => cmd.nonce === since);
  if (idx >= 0) return queue[idx + 1] ?? null;
  return queue[0] ?? null;
}

function wake(key: string): void {
  const set = waiters.get(key);
  if (set) {
    for (const resolve of set) resolve();
    set.clear();
  }
}

function waitFor(key: string, ms: number, req: IncomingMessage): Promise<void> {
  return new Promise((resolve) => {
    const set = waiters.get(key) || new Set<() => void>();
    waiters.set(key, set);
    const done = () => {
      clearTimeout(timer);
      set.delete(done);
      req.removeListener("close", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    set.add(done);
    req.on("close", done);
  });
}

function stopCommand(sessionId: string): StoredStopCommand | undefined {
  const cmd = commands[sessionId];
  return cmd && !Array.isArray(cmd) && "code" in cmd ? (cmd as StoredStopCommand) : undefined;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname === "/healthz") return json(res, 200, { ok: true });

    // Alarm commands are a QUEUE (same as worker.ts): back-to-back
    // sets must not overwrite each other before the resident poll.
    if (url.pathname === "/commands/set" && req.method === "POST") {
      if (!tokenOk(req, ADMIN_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = await readBody(req);
      const { hour, minute, nonce, ts, sig } = body;
      if (!Number.isInteger(hour) || !Number.isInteger(minute) || !nonce || !ts || !sig) {
        return json(res, 400, { error: "hour/minute/nonce/ts/sig required" });
      }
      const queue = loadQueue();
      queue.push({ ...body, createdAt: Date.now() } as StoredSetCommand);
      commands["commands"] = queue.slice(-MAX_COMMAND_QUEUE);
      persist();
      wake("set-command");
      return json(res, 200, { ok: true, nonce, queued: commands["commands"].length });
    }
    if (url.pathname === "/commands/set" && req.method === "GET") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const since = url.searchParams.get("since") || "";
      const waitSec = Math.min(
        MAX_LONG_POLL_SEC,
        Math.max(0, Number(url.searchParams.get("wait") || 25)),
      );
      const deadline = Date.now() + waitSec * 1000;
      let cmd = nextCommand(loadQueue(), since);
      while (!cmd && Date.now() < deadline) {
        await waitFor("set-command", deadline - Date.now(), req);
        cmd = nextCommand(loadQueue(), since);
      }
      if (!cmd) {
        res.writeHead(204);
        return res.end();
      }
      const { createdAt: _createdAt, ...pub } = cmd;
      return json(res, 200, pub);
    }
    if (url.pathname === "/commands/set/ack" && req.method === "POST") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = await readBody(req).catch((): Record<string, unknown> => ({}));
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
    const sessionId = m[1] ?? "";
    const action = m[2] ?? "";
    if (!SESSION_ID_PATTERN.test(sessionId)) return json(res, 400, { error: "bad session" });

    if (action === "stop" && req.method === "POST") {
      if (!tokenOk(req, ADMIN_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = await readBody(req);
      if (typeof body.code !== "string" || !STOP_CODE_PATTERN.test(body.code)) {
        return json(res, 400, { error: "code must be 6 digits" });
      }
      const stored: StoredStopCommand = {
        code: body.code,
        createdAt: Date.now(),
        ackedAt: null,
      };
      commands[sessionId] = stored;
      persist();
      wake(sessionId);
      return json(res, 200, { ok: true, session: sessionId });
    }

    if (action === "command" && req.method === "GET") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const waitSec = Math.min(
        MAX_LONG_POLL_SEC,
        Math.max(0, Number(url.searchParams.get("wait") || 25)),
      );
      const deadline = Date.now() + waitSec * 1000;
      while (!stopCommand(sessionId) && Date.now() < deadline) {
        await waitFor(sessionId, deadline - Date.now(), req);
      }
      const cmd = stopCommand(sessionId);
      if (!cmd) {
        res.writeHead(204);
        return res.end();
      }
      const stop: StopCommand = { type: "stop", session: sessionId, code: cmd.code };
      return json(res, 200, stop);
    }

    if (action === "ack" && req.method === "POST") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const cmd = stopCommand(sessionId);
      if (cmd) {
        cmd.ackedAt = Date.now();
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
setInterval(
  () => {
    const cutoff = Date.now() - 24 * 3600 * 1000;
    let changed = false;
    for (const [k, v] of Object.entries(commands)) {
      if (v && !Array.isArray(v) && typeof v.createdAt === "number" && v.createdAt < cutoff) {
        delete commands[k];
        changed = true;
      }
    }
    if (changed) persist();
  },
  3600 * 1000,
).unref();

server.listen(PORT, "127.0.0.1", () => {
  console.log(`myu-alarm server listening on 127.0.0.1:${PORT}`);
});
