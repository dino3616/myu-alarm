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
  /** Snooze guard (activity-observation based) on/off. */
  guardEnabled: boolean;
  /** Watch window after a proof stop, in minutes. */
  guardWindowMin: number;
  /** Inactivity inside the window that counts as possible snoozing, in minutes. */
  guardInactivityMin: number;
  /**
   * How the guard can be dismissed before it rings:
   * 0 = "起きてる" button in the app, 1 = strict (no button; proof again when it rings).
   */
  guardConfirmMode: 0 | 1;
}

export const FADE_OPTIONS = [15, 30, 60, 300] as const;

export const GUARD_WINDOW_OPTIONS = [30, 60, 90, 120] as const;

export const GUARD_INACTIVITY_OPTIONS = [5, 10, 15, 20, 30] as const;

export const DEFAULT_SETTINGS: AlarmSettings = {
  fadeSec: 30,
  vibAmp: 200,
  vibPattern: 0,
  earphoneOnly: true,
  noEarphone: 0,
  guardEnabled: true,
  guardWindowMin: 60,
  guardInactivityMin: 15,
  guardConfirmMode: 0,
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
    guardEnabled: Boolean(s.guardEnabled),
    guardWindowMin: (GUARD_WINDOW_OPTIONS as readonly number[]).includes(s.guardWindowMin)
      ? s.guardWindowMin
      : DEFAULT_SETTINGS.guardWindowMin,
    guardInactivityMin: (GUARD_INACTIVITY_OPTIONS as readonly number[]).includes(
      s.guardInactivityMin,
    )
      ? s.guardInactivityMin
      : DEFAULT_SETTINGS.guardInactivityMin,
    guardConfirmMode: (s.guardConfirmMode === 1 ? 1 : 0) as 0 | 1,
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
