import { describe, expect, test } from "bun:test";
import worker, { Mailbox, type Env, type StoredStopCommand } from "./worker.ts";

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
        body: { hour: 8, minute: 0, nonce: "n", ts: 1, sig: "s" },
      }),
      env,
    );
    expect(wrongRole.status).toBe(401);
  });

  test("set -> get -> ack drains the queue", async () => {
    const { env } = setup();
    const command = { hour: 8, minute: 0, fade: 30, nonce: "nonce-1", ts: 123, sig: "sig-1" };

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
        body: { code: "123456" },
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
    expect(await got.json()).toEqual({ type: "stop", session, code: "123456" });

    const acked = await worker.fetch(
      req(`/sessions/${session}/ack`, { method: "POST", token: DEVICE, body: {} }),
      env,
    );
    expect(acked.status).toBe(200);
    expect(await acked.json()).toEqual({ ok: true });

    const stored = map.get(`session:${session}`) as StoredStopCommand;
    expect(stored.code).toBe("123456");
    expect(typeof stored.ackedAt).toBe("number");
  });
});
