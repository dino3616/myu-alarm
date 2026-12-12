import { describe, expect, it } from "vite-plus/test";

import { alarmTimeLabel, nextAlarm, sortAlarms } from "./alarms";
import type { AlarmRecord } from "../modules/myu-alarm/src/myu-alarm-module";

function alarm(partial: Partial<AlarmRecord>): AlarmRecord {
  return {
    id: "X",
    hour: 8,
    minute: 0,
    triggerAtMillis: 0,
    fadeSec: 30,
    guardEnabled: true,
    guardWindowMin: 60,
    guardInactivityMin: 15,
    enabled: true,
    state: "waiting",
    sessionId: "",
    source: "manual",
    ...partial,
  };
}

describe("sortAlarms", () => {
  it("puts ringing/queued/guarding before waiting, done last", () => {
    const list = sortAlarms([
      alarm({ id: "done", state: "done", triggerAtMillis: 1 }),
      alarm({ id: "wait-late", triggerAtMillis: 300 }),
      alarm({ id: "ring", state: "ringing", triggerAtMillis: 50 }),
      alarm({ id: "wait-early", triggerAtMillis: 200 }),
      alarm({ id: "queue", state: "queued", triggerAtMillis: 60 }),
      alarm({ id: "guard", state: "guarding", triggerAtMillis: 40 }),
    ]);
    expect(list.map((a) => a.id)).toEqual([
      "ring",
      "queue",
      "guard",
      "wait-early",
      "wait-late",
      "done",
    ]);
  });
});

describe("nextAlarm", () => {
  it("returns earliest enabled waiting alarm, ignoring disabled/done", () => {
    const next = nextAlarm([
      alarm({ id: "a", triggerAtMillis: 300 }),
      alarm({ id: "b", triggerAtMillis: 200, enabled: false }),
      alarm({ id: "c", triggerAtMillis: 100, state: "done" }),
      alarm({ id: "d", triggerAtMillis: 250 }),
    ]);
    expect(next?.id).toBe("d");
  });

  it("returns null when nothing is waiting", () => {
    expect(nextAlarm([alarm({ state: "done" })])).toBeNull();
  });
});

describe("alarmTimeLabel", () => {
  it("zero-pads", () => {
    expect(alarmTimeLabel(alarm({ hour: 2, minute: 5 }))).toBe("02:05");
  });
});
