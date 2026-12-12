import type { AlarmRecord } from "../modules/myu-alarm/src/myu-alarm-module";

/**
 * Pure helpers for the alarm list (OOUI: Alarm is a collection now).
 * Native code owns persistence/scheduling; these only shape display.
 */

const STATE_ORDER: Record<AlarmRecord["state"], number> = {
  ringing: 0,
  queued: 1,
  guarding: 2,
  waiting: 3,
  done: 4,
};

/** Active first (ringing/queued/guarding), then waiting by time, done last. */
export function sortAlarms(alarms: AlarmRecord[]): AlarmRecord[] {
  return [...alarms].sort((a, b) => {
    const byState = STATE_ORDER[a.state] - STATE_ORDER[b.state];
    if (byState !== 0) return byState;
    return a.triggerAtMillis - b.triggerAtMillis;
  });
}

/** The next alarm that will ring (enabled + waiting, earliest). */
export function nextAlarm(alarms: AlarmRecord[]): AlarmRecord | null {
  const waiting = alarms.filter((a) => a.enabled && a.state === "waiting");
  if (waiting.length === 0) return null;
  return waiting.reduce((earliest, a) =>
    a.triggerAtMillis < earliest.triggerAtMillis ? a : earliest,
  );
}

export function alarmTimeLabel(a: AlarmRecord): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(a.hour)}:${pad(a.minute)}`;
}

export const ALARM_STATE_LABELS: Record<AlarmRecord["state"], string> = {
  waiting: "待機",
  queued: "鳴動待ち（前の証明後に鳴る）",
  ringing: "鳴動中",
  guarding: "二度寝監視中",
  done: "完了",
};
