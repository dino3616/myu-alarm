import { describe, expect, it } from "vite-plus/test";

import { parseConnect, parseRemoteSet, parseRemoteStop } from "./deep-link";

describe("parseRemoteSet", () => {
  it("parses hour/minute and setting patches", () => {
    const cmd = parseRemoteSet(
      "myualarm://set?hour=8&minute=0&fade=30&vibe=255&guard=1&window=90&inactive=10",
    );
    expect(cmd).toEqual({
      hour: 8,
      minute: 0,
      patch: {
        fadeSec: 30,
        vibAmp: 255,
        guardEnabled: true,
        guardWindowMin: 90,
        guardInactivityMin: 10,
      },
    });
  });

  it("rejects other schemes, actions, and invalid times", () => {
    expect(parseRemoteSet("https://set?hour=8&minute=0")).toBeNull();
    expect(parseRemoteSet("myualarm://stop?hour=8&minute=0")).toBeNull();
    expect(parseRemoteSet("myualarm://set?hour=24&minute=0")).toBeNull();
    expect(parseRemoteSet("myualarm://set?hour=8")).toBeNull();
    expect(parseRemoteSet("not a url")).toBeNull();
  });

  it("ignores invalid optional parameters", () => {
    const cmd = parseRemoteSet("myualarm://set?hour=7&minute=30&fade=42&vibe=999&inactive=12");
    expect(cmd).toEqual({ hour: 7, minute: 30, patch: {} });
  });
});

describe("parseRemoteStop", () => {
  const sig = "a".repeat(96);
  it("parses a signed stop link", () => {
    expect(parseRemoteStop(`myualarm://stop?session=K7QX2M&nonce=n1&ts=123&sig=${sig}`)).toEqual({
      session: "K7QX2M",
      nonce: "n1",
      ts: 123,
      sig,
    });
  });

  it("rejects malformed stop links (incl. the old 6-digit code)", () => {
    expect(parseRemoteStop("myualarm://stop?session=K7QX2M&code=123456")).toBeNull();
    expect(parseRemoteStop(`myualarm://stop?session=K7QX2M&nonce=n1&ts=123`)).toBeNull();
    expect(parseRemoteStop(`myualarm://stop?session=K7QX2M&nonce=n1&ts=abc&sig=${sig}`)).toBeNull();
    expect(parseRemoteStop(`https://stop?session=K7QX2M&nonce=n1&ts=123&sig=${sig}`)).toBeNull();
  });
});

describe("parseConnect", () => {
  it("parses server and token", () => {
    expect(
      parseConnect("myualarm://connect?server=https://example.workers.dev&token=abc12345"),
    ).toEqual({ serverUrl: "https://example.workers.dev", deviceToken: "abc12345" });
  });

  it("rejects http servers and short tokens", () => {
    expect(parseConnect("myualarm://connect?server=http://example.com&token=abc12345")).toBeNull();
    expect(parseConnect("myualarm://connect?server=https://example.com&token=short")).toBeNull();
  });

  it("set links cannot carry connection parameters", () => {
    const cmd = parseRemoteSet(
      "myualarm://set?hour=8&minute=0&server=https://evil.example&token=abc12345",
    );
    expect(cmd).toEqual({ hour: 8, minute: 0, patch: {} });
  });
});
