import { describe, expect, test } from "bun:test";
import {
  confirmAwakePayload,
  deletePayload,
  sanitizeAckResult,
  sanitizeSetCommand,
  setPayload,
  stopPayload,
} from "./index.ts";

const SIG = "a".repeat(96);

describe("canonical payloads", () => {
  test("payload formats are stable (app verifies byte-for-byte)", () => {
    expect(setPayload({ hour: 5, minute: 0, fade: 30, guard: 1, window: 60, inactive: 15, nonce: "n1", ts: 123 })).toBe(
      "set:5:0:30:1:60:15:n1:123",
    );
    expect(deletePayload({ type: "delete", hour: 5, minute: 0, nonce: "n1", ts: 123 })).toBe(
      "delete:5:0:n1:123",
    );
    expect(stopPayload({ session: "ABC234", nonce: "n1", ts: 123 })).toBe("stop:ABC234:n1:123");
    expect(confirmAwakePayload({ nonce: "n1", ts: 123 })).toBe("confirm-awake:n1:123");
  });
});

describe("sanitizeSetCommand", () => {
  test("confirm-awake needs no hour/minute and drops extra fields", () => {
    const cmd = sanitizeSetCommand({
      type: "confirm-awake",
      nonce: "n1",
      ts: 123,
      sig: SIG,
      hour: 5,
      evil: "x",
    });
    expect(cmd).toEqual({ type: "confirm-awake", nonce: "n1", ts: 123, sig: SIG });
  });

  test("confirm-awake still requires nonce/ts/sig", () => {
    expect(sanitizeSetCommand({ type: "confirm-awake", ts: 123, sig: SIG })).toBeNull();
    expect(sanitizeSetCommand({ type: "confirm-awake", nonce: "n1", sig: SIG })).toBeNull();
    expect(sanitizeSetCommand({ type: "confirm-awake", nonce: "n1", ts: 123, sig: "short" })).toBeNull();
  });

  test("set/delete still require a valid time", () => {
    expect(sanitizeSetCommand({ type: "delete", nonce: "n1", ts: 123, sig: SIG })).toBeNull();
    expect(
      sanitizeSetCommand({ type: "delete", hour: 5, minute: 0, nonce: "n1", ts: 123, sig: SIG }),
    ).toEqual({ type: "delete", hour: 5, minute: 0, nonce: "n1", ts: 123, sig: SIG });
  });
});

describe("sanitizeAckResult", () => {
  test("applied 0 is preserved (not confused with unknown)", () => {
    const ack = sanitizeAckResult({
      nonce: "n1",
      applied: 0,
      remaining: [{ hour: 5, minute: 0, state: "ringing", enabled: true, guardOrigin: true }],
    });
    expect(ack).toEqual({
      nonce: "n1",
      applied: 0,
      remaining: [{ hour: 5, minute: 0, state: "ringing", enabled: true, guardOrigin: true }],
    });
  });

  test("old-app ack without applied/remaining becomes null, not 0", () => {
    expect(sanitizeAckResult({ nonce: "n1" })).toEqual({ nonce: "n1", applied: null, remaining: null });
  });

  test("invalid remaining rows become null; bad nonce rejected", () => {
    const ack = sanitizeAckResult({
      nonce: "n1",
      applied: 2,
      remaining: [{ hour: 99, minute: 0, state: "ringing", enabled: true, guardOrigin: false }],
    });
    expect(ack?.applied).toBe(2);
    expect(ack?.remaining).toBeNull();
    expect(sanitizeAckResult({ nonce: "has space", applied: 1 })).toBeNull();
  });
});
