import { describe, expect, test } from "bun:test";
import worker, { Mailbox, type Env } from "./worker.ts";

const ADMIN = "admin-token-for-test";
const DEVICE = "device-token-for-test";

/** Map-backed Durable Object storage mock (values cloned like real DO storage). */
function mockStorage() {
  const map = new Map<string, unknown>();
  const storage = {
    async get<T>(key: string): Promise<T | undefined> {
      const value = map.get(key);
      return value === undefined ? undefined : (structuredClone(value) as T);
    },
    async put(key: string, value: unknown): Promise<void> {
      map.set(key, structuredClone(value));
    },
    async delete(key: string): Promise<boolean> {
      return map.delete(key);
    },
    async list<T>(options?: { prefix?: string }): Promise<Map<string, T>> {
      const out = new Map<string, T>();
      for (const [key, value] of map) {
        if (!options?.prefix || key.startsWith(options.prefix)) {
          out.set(key, structuredClone(value) as T);
        }
      }
      return out;
    },
  };
  return { map, storage };
}

function setup() {
  const { map, storage } = mockStorage();
  const mailbox = new Mailbox({ storage } as unknown as DurableObjectState, {} as Env);
  const env: Env = {
    ADMIN_TOKEN: ADMIN,
    DEVICE_TOKEN: DEVICE,
    MAILBOX: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: (request: Request) => mailbox.fetch(request) }),
    } as unknown as DurableObjectNamespace,
  };
  return { map, env };
}

function req(
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Request {
  return new Request(`http://localhost${path}`, {
    method: init.method ?? "GET",
    headers: {
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
}

describe("worker", () => {
  test("healthz is public", async () => {
    const { env } = setup();
    const res = await worker.fetch(req("/healthz"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("unauthenticated and wrong-role requests get 401", async () => {
    const { env } = setup();
    const noToken = await worker.fetch(req("/commands/set?wait=0"), env);
    expect(noToken.status).toBe(401);

    // Device token must not reach the admin set route.
    const wrongRole = await worker.fetch(
      req("/commands/set", {
        method: "POST",
        token: DEVICE,
        body: { hour: 8, minute: 0, nonce: "n", ts: 1, sig: "a".repeat(96) },
      }),
      env,
    );
    expect(wrongRole.status).toBe(401);
  });

  test("set -> get -> ack drains the queue", async () => {
    const { env } = setup();
    const command = { hour: 8, minute: 0, fade: 30, nonce: "nonce-1", ts: 123, sig: "a".repeat(96) };

    const posted = await worker.fetch(
      req("/commands/set", { method: "POST", token: ADMIN, body: command }),
      env,
    );
    expect(posted.status).toBe(200);
    expect(await posted.json()).toEqual({ ok: true, nonce: "nonce-1", queued: 1 });

    const got = await worker.fetch(req("/commands/set?wait=0", { token: DEVICE }), env);
    expect(got.status).toBe(200);
    // createdAt is server-internal and must not leak to the device.
    expect(await got.json()).toEqual(command);

    const acked = await worker.fetch(
      req("/commands/set/ack", { method: "POST", token: DEVICE, body: { nonce: "nonce-1" } }),
      env,
    );
    expect(acked.status).toBe(200);
    expect(await acked.json()).toEqual({ ok: true });

    const empty = await worker.fetch(
      req("/commands/set?wait=0&since=nonce-1", { token: DEVICE }),
      env,
    );
    expect(empty.status).toBe(204);
  });

  test("stop -> command -> ack", async () => {
    const { map, env } = setup();
    const session = "ABC234";

    const posted = await worker.fetch(
      req(`/sessions/${session}/stop`, {
        method: "POST",
        token: ADMIN,
        body: { nonce: "stop-nonce-1", ts: 123, sig: "s".repeat(96) },
      }),
      env,
    );
    expect(posted.status).toBe(200);
    expect(await posted.json()).toEqual({ ok: true, session });

    const got = await worker.fetch(
      req(`/sessions/${session}/command?wait=0`, { token: DEVICE }),
      env,
    );
    expect(got.status).toBe(200);
    expect(await got.json()).toEqual({
      type: "stop",
      session,
      nonce: "stop-nonce-1",
      ts: 123,
      sig: "s".repeat(96),
    });

    const acked = await worker.fetch(
      req(`/sessions/${session}/ack`, { method: "POST", token: DEVICE, body: {} }),
      env,
    );
    expect(acked.status).toBe(200);
    expect(await acked.json()).toEqual({ ok: true });

    // Ack deletes the record: the stop command must not stay replayable.
    expect(map.get(`session:${session}`)).toBeUndefined();
    const afterAck = await worker.fetch(
      req(`/sessions/${session}/command?wait=0`, { token: DEVICE }),
      env,
    );
    expect(afterAck.status).toBe(204);
  });

  test("invalid set commands are rejected, unknown fields stripped", async () => {
    const { env } = setup();
    const base = { hour: 8, minute: 0, nonce: "n1", ts: 123, sig: "b".repeat(96) };
    for (const bad of [
      { ...base, hour: 24 },
      { ...base, minute: -1 },
      { ...base, nonce: "has space" },
      { ...base, ts: "123" },
      { ...base, sig: "short" },
      { ...base, type: "explode" },
      { ...base, fade: 99999 },
    ]) {
      const res = await worker.fetch(
        req("/commands/set", { method: "POST", token: ADMIN, body: bad }),
        env,
      );
      expect(res.status).toBe(400);
    }
    const posted = await worker.fetch(
      req("/commands/set", {
        method: "POST",
        token: ADMIN,
        body: { ...base, evil: "x".repeat(1000) },
      }),
      env,
    );
    expect(posted.status).toBe(200);
    const got = await worker.fetch(req("/commands/set?wait=0", { token: DEVICE }), env);
    expect(await got.json()).toEqual(base);
  });

  test("duplicate nonce is idempotent, concurrent posts both queue", async () => {
    const { env } = setup();
    const mk = (nonce: string) => ({
      hour: 8,
      minute: 0,
      nonce,
      ts: 123,
      sig: "c".repeat(96),
    });
    const [a, b] = await Promise.all([
      worker.fetch(req("/commands/set", { method: "POST", token: ADMIN, body: mk("cc-1") }), env),
      worker.fetch(req("/commands/set", { method: "POST", token: ADMIN, body: mk("cc-2") }), env),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const dup = await worker.fetch(
      req("/commands/set", { method: "POST", token: ADMIN, body: mk("cc-1") }),
      env,
    );
    expect(await dup.json()).toEqual({ ok: true, nonce: "cc-1", queued: 2, duplicate: true });
  });

  test("oversized body gets 413 and responses are no-store", async () => {
    const { env } = setup();
    const res = await worker.fetch(
      req("/commands/set", {
        method: "POST",
        token: ADMIN,
        body: { hour: 8, minute: 0, nonce: "big", ts: 1, sig: "d".repeat(96), pad: "x".repeat(20000) },
      }),
      env,
    );
    expect(res.status).toBe(413);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("expired stop command is dropped", async () => {
    const { map, env } = setup();
    map.set("session:ABC234", {
      nonce: "old",
      ts: 1,
      sig: "s".repeat(96),
      createdAt: Date.now() - 25 * 3600 * 1000,
      ackedAt: null,
    });
    const res = await worker.fetch(req("/sessions/ABC234/command?wait=0", { token: DEVICE }), env);
    expect(res.status).toBe(204);
    expect(map.get("session:ABC234")).toBeUndefined();
  });
  test("rate limiter binding caps floods with 429", async () => {
    const { env } = setup();
    env.RATE_LIMITER = {
      limit: async () => ({ success: false }),
    } as unknown as RateLimit;
    const res = await worker.fetch(req("/healthz"), env);
    expect(res.status).toBe(429);
  });
});
