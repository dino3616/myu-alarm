export type VibPattern = 0 | 1 | 2;
export type NoEarphoneBehavior = 0 | 1; // 0 = speaker, 1 = vibrate only

export interface AlarmSettings {
  /** Fade-in duration in seconds. */
  fadeSec: number;
  /** Vibration amplitude, 1..255 (Android VibrationEffect amplitude). */
  vibAmp: number;
  vibPattern: VibPattern;
  /** When earphones are connected, ring only inside them. */
  earphoneOnly: boolean;
  /** What to do when earphoneOnly is on but no earphones are connected. */
  noEarphone: NoEarphoneBehavior;
}

export const FADE_OPTIONS = [15, 30, 60, 300] as const;

export const DEFAULT_SETTINGS: AlarmSettings = {
  fadeSec: 60,
  vibAmp: 200,
  vibPattern: 0,
  earphoneOnly: true,
  noEarphone: 0,
};

export function clampSettings(s: AlarmSettings): AlarmSettings {
  return {
    fadeSec: FADE_OPTIONS.includes(s.fadeSec as (typeof FADE_OPTIONS)[number])
      ? s.fadeSec
      : DEFAULT_SETTINGS.fadeSec,
    vibAmp: Math.max(1, Math.min(255, Math.round(s.vibAmp))),
    vibPattern: (s.vibPattern === 1 || s.vibPattern === 2 ? s.vibPattern : 0) as VibPattern,
    earphoneOnly: Boolean(s.earphoneOnly),
    noEarphone: (s.noEarphone === 1 ? 1 : 0) as NoEarphoneBehavior,
  };
}

/** Next occurrence of hour:minute (local time) strictly after `now`. */
export function nextTriggerMillis(hour: number, minute: number, now: Date = new Date()): number {
  const d = new Date(now);
  d.setHours(hour, minute, 0, 0);
  if (d.getTime() <= now.getTime()) {
    d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

export function formatDateTime(millis: number): string {
  if (!millis) return "なし";
  const d = new Date(millis);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
