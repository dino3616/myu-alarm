// myu-alarm remote-stop server: HTTPS long-polling, no Firebase.
//
// The app long-polls while ringing; みゅ posts an ECDSA-signed stop
// command after judging the wake-up photo. Even if the URL leaks, a
// third party cannot stop the alarm (they don't hold the private key).
// Tokens below only gate spam/DoS.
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
import { createHash, timingSafeEqual } from "node:crypto";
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
  nonce: string;
  ts: number;
  sig: string;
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
  /** Ack reports by command nonce (applied + remaining), for the CLI. */
  acks?: Record<string, AckResult>;
} & Record<
  string,
  StoredStopCommand | StoredSetCommand[] | StoredSetCommand | Record<string, AckResult> | undefined
>;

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
  // Hash both sides to a fixed size first: no length/content timing leak.
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(data);
}

/** JSON body with a hard size cap; null when too large. */
async function readBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += (c as Buffer).byteLength;
    if (total > MAX_REQUEST_BODY_BYTES) return null;
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  try {
    const body: unknown = JSON.parse(text);
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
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
  if (!cmd || Array.isArray(cmd) || !("sig" in cmd)) return undefined;
  const stored = cmd as StoredStopCommand;
  if (Date.now() - (stored.createdAt || 0) >= STOP_COMMAND_TTL_MS) {
    delete commands[sessionId];
    persist();
    return undefined;
  }
  return stored;
}

/** Store an ack report and wake any admin CLI waiting on it. */
function storeAck(ack: AckResult): void {
  const acks = commands.acks ?? {};
  const cutoff = Date.now() - ACK_RESULT_TTL_MS;
  for (const [nonce, old] of Object.entries(acks)) {
    if ((old?.ackedAt || 0) < cutoff) delete acks[nonce];
  }
  acks[ack.nonce] = ack;
  commands.acks = acks;
  persist();
  wake(`ack:${ack.nonce}`);
}

function freshAck(nonce: string): AckResult | undefined {
  const ack = commands.acks?.[nonce];
  if (!ack) return undefined;
  if (Date.now() - (ack.ackedAt || 0) >= ACK_RESULT_TTL_MS) {
    delete commands.acks?.[nonce];
    persist();
    return undefined;
  }
  return ack;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname === "/healthz") {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return json(res, 405, { error: "method not allowed" });
      }
      return json(res, 200, { ok: true });
    }

    // Alarm commands are a QUEUE (same as worker.ts): back-to-back
    // sets must not overwrite each other before the resident poll.
    if (url.pathname === "/commands/set" && req.method === "POST") {
      if (!tokenOk(req, ADMIN_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = await readBody(req);
      if (body === null) return json(res, 413, { error: "body too large" });
      const cmd = sanitizeSetCommand(body);
      if (!cmd) return json(res, 400, { error: "invalid command" });
      const queue = loadQueue();
      if (queue.some((queued) => queued.nonce === cmd.nonce)) {
        return json(res, 200, { ok: true, nonce: cmd.nonce, queued: queue.length, duplicate: true });
      }
      queue.push({ ...cmd, createdAt: Date.now() } as StoredSetCommand);
      commands["commands"] = queue.slice(-MAX_COMMAND_QUEUE);
      persist();
      wake("set-command");
      return json(res, 200, { ok: true, nonce: cmd.nonce, queued: commands["commands"].length });
    }
    if (url.pathname === "/commands/set" && req.method === "GET") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const since = (url.searchParams.get("since") || "").slice(0, 128);
      const waitRaw = Number(url.searchParams.get("wait") || 25);
      const waitSec = Number.isFinite(waitRaw)
        ? Math.min(MAX_LONG_POLL_SEC, Math.max(0, waitRaw))
        : 0;
      const deadline = Date.now() + waitSec * 1000;
      let cmd = nextCommand(loadQueue(), since);
      while (!cmd && Date.now() < deadline) {
        await waitFor("set-command", deadline - Date.now(), req);
        cmd = nextCommand(loadQueue(), since);
      }
      if (!cmd) {
        res.writeHead(204, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        return res.end();
      }
      const { createdAt: _createdAt, ...pub } = cmd;
      return json(res, 200, pub);
    }
    if (url.pathname === "/commands/set/ack" && req.method === "POST") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = (await readBody(req).catch((): null => null)) ?? {};
      const queue = loadQueue();
      const idx = queue.findIndex((cmd) => cmd.nonce === body.nonce);
      if (idx >= 0) {
        commands["commands"] = queue.slice(idx + 1);
        persist();
      }
      const ack = sanitizeAckResult(body);
      if (ack) storeAck({ ...ack, ackedAt: Date.now() });
      return json(res, 200, { ok: true });
    }
    // Admin read-back of the app's ack report (applied + remaining).
    const ackMatch = url.pathname.match(/^\/commands\/ack\/([^/]+)$/);
    if (ackMatch && req.method === "GET") {
      if (!tokenOk(req, ADMIN_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const nonce = ackMatch[1] ?? "";
      if (!NONCE_PATTERN.test(nonce)) return json(res, 400, { error: "bad nonce" });
      const waitRaw = Number(url.searchParams.get("wait") || 25);
      const waitSec = Number.isFinite(waitRaw)
        ? Math.min(MAX_LONG_POLL_SEC, Math.max(0, waitRaw))
        : 0;
      const deadline = Date.now() + waitSec * 1000;
      while (!freshAck(nonce) && Date.now() < deadline) {
        await waitFor(`ack:${nonce}`, deadline - Date.now(), req);
      }
      const ack = freshAck(nonce);
      if (!ack) return json(res, 404, { ok: false, status: "pending", nonce });
      return json(res, 200, { ok: true, status: "acked", ...ack });
    }

    const m = url.pathname.match(/^\/sessions\/([^/]+)\/(stop|command|ack)$/);
    if (!m) return json(res, 404, { error: "not found" });
    const sessionId = m[1] ?? "";
    const action = m[2] ?? "";
    if (!SESSION_ID_PATTERN.test(sessionId)) return json(res, 400, { error: "bad session" });

    if (action === "stop" && req.method === "POST") {
      if (!tokenOk(req, ADMIN_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = await readBody(req);
      if (body === null) return json(res, 413, { error: "body too large" });
      const stop = sanitizeStopCommand(body);
      if (!stop) return json(res, 400, { error: "invalid stop command" });
      const stored: StoredStopCommand = {
        ...stop,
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
      const waitRaw = Number(url.searchParams.get("wait") || 25);
      const waitSec = Number.isFinite(waitRaw)
        ? Math.min(MAX_LONG_POLL_SEC, Math.max(0, waitRaw))
        : 0;
      const deadline = Date.now() + waitSec * 1000;
      while (!stopCommand(sessionId) && Date.now() < deadline) {
        await waitFor(sessionId, deadline - Date.now(), req);
      }
      const cmd = stopCommand(sessionId);
      if (!cmd) {
        res.writeHead(204, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        return res.end();
      }
      const stop: StopCommand = { type: "stop", session: sessionId, nonce: cmd.nonce, ts: cmd.ts, sig: cmd.sig };
      return json(res, 200, stop);
    }

    if (action === "ack" && req.method === "POST") {
      if (!tokenOk(req, DEVICE_TOKEN)) return json(res, 401, { error: "unauthorized" });
      const body = (await readBody(req).catch((): null => null)) ?? {};
      // Delete on ack: a stop command must not stay replayable/stored.
      // The ack report is kept under the command nonce for the CLI.
      const stored = stopCommand(sessionId);
      if (stored) {
        delete commands[sessionId];
        persist();
      }
      const nonce = typeof body.nonce === "string" ? body.nonce : stored?.nonce;
      const ack = nonce ? sanitizeAckResult({ ...body, nonce }) : null;
      if (ack) storeAck({ ...ack, ackedAt: Date.now() });
      return json(res, 200, { ok: true });
    }

    return json(res, 405, { error: "method not allowed" });
  } catch (e) {
    console.error("unhandled error", e instanceof Error ? e.message : "unknown");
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
