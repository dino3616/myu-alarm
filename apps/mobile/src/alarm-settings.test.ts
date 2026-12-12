import { describe, expect, it } from "vite-plus/test";

import { clampSettings, DEFAULT_SETTINGS, nextTriggerMillis } from "./alarm-settings";

describe("clampSettings", () => {
  it("clamps amplitude and rejects unknown fade values", () => {
    const s = clampSettings({ ...DEFAULT_SETTINGS, vibAmp: 999, fadeSec: 42 });
    expect(s.vibAmp).toBe(255);
    expect(s.fadeSec).toBe(DEFAULT_SETTINGS.fadeSec);
  });
});

describe("nextTriggerMillis", () => {
  it("rolls to tomorrow when the time already passed", () => {
    const now = new Date(2026, 11, 12, 23, 0, 0);
    const t = new Date(nextTriggerMillis(7, 30, now));
    expect(t.getDate()).toBe(13);
    expect(t.getHours()).toBe(7);
    expect(t.getMinutes()).toBe(30);
  });

  it("stays today when the time is ahead", () => {
    const now = new Date(2026, 11, 12, 6, 0, 0);
    const t = new Date(nextTriggerMillis(7, 30, now));
    expect(t.getDate()).toBe(12);
  });
});
