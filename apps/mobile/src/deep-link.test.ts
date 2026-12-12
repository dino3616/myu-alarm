import { describe, expect, it } from "vite-plus/test";

import { parseRemoteSet, parseRemoteStop } from "./deep-link";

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
  it("parses session and code", () => {
    expect(parseRemoteStop("myualarm://stop?session=K7QX2M&code=123456")).toEqual({
      session: "K7QX2M",
      code: "123456",
    });
  });

  it("rejects malformed stop links", () => {
    expect(parseRemoteStop("myualarm://stop?session=K7QX2M")).toBeNull();
    expect(parseRemoteStop("myualarm://stop?code=123456")).toBeNull();
    expect(parseRemoteStop("myualarm://stop?session=K7QX2M&code=12345")).toBeNull();
    expect(parseRemoteStop("https://stop?session=K7QX2M&code=123456")).toBeNull();
  });
});
