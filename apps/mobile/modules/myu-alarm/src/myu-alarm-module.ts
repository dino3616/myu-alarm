import { requireNativeModule } from "expo-modules-core";

import type { AlarmSettings } from "../../../src/alarm-settings";

export interface AlarmState {
  nextAlarmMillis: number;
  sessionId: string;
  stopped: boolean;
  ringing: boolean;
  guardWatchUntilMillis: number;
  guardLastActivityMillis: number;
}

export type AlarmStateName = "waiting" | "queued" | "ringing" | "guarding" | "done";

/** One Alarm object. Multiple can exist; each has its own state. */
export interface AlarmRecord {
  id: string;
  hour: number;
  minute: number;
  triggerAtMillis: number;
  fadeSec: number;
  guardEnabled: boolean;
  guardWindowMin: number;
  guardInactivityMin: number;
  enabled: boolean;
  state: AlarmStateName;
  sessionId: string;
  source: string;
}

export interface AddAlarmConfig {
  hour: number;
  minute: number;
  fadeSec?: number;
  guardEnabled?: boolean;
  guardWindowMin?: number;
  guardInactivityMin?: number;
  source?: string;
}

export interface PermissionState {
  notifications: boolean;
  exactAlarm: boolean;
  fullScreenIntent: boolean;
  batteryOptimizationIgnored: boolean;
}

export interface RemoteConfig {
  serverUrl: string;
  /** The token itself never crosses into JS (Keystore-encrypted natively). */
  hasDeviceToken: boolean;
  residentEnabled: boolean;
  lastPollAtMillis: number;
  lastPollStatus: string;
}

interface MyuAlarmNativeModule {
  getSettings(): AlarmSettings;
  setSettings(settings: AlarmSettings): void;
  getState(): AlarmState;
  getPermissions(): PermissionState;
  getAlarms(): AlarmRecord[];
  addAlarm(cfg: AddAlarmConfig): string;
  deleteAlarm(id: string): boolean;
  setAlarmEnabled(id: string, enabled: boolean): boolean;
  scheduleAlarm(triggerAtMillis: number): void;
  scheduleTest(): void;
  cancelAlarm(): void;
  verifySignedStop(session: string, nonce: string, ts: number, sig: string): boolean;
  confirmAwake(): void;
  getRemoteConfig(): RemoteConfig;
  setRemoteConfig(cfg: Partial<RemoteConfig> & { deviceToken?: string }): void;
  startResident(): void;
  emergencyStop(): void;
  openNotificationSettings(): void;
  openExactAlarmSettings(): void;
  openFullScreenIntentSettings(): void;
  requestBatteryOptimizationExemption(): void;
  openAppSettings(): void;
}

let nativeModule: MyuAlarmNativeModule | null = null;
try {
  nativeModule = requireNativeModule<MyuAlarmNativeModule>("MyuAlarm");
} catch {
  // Expo Go: the native alarm core is unavailable.
  // The settings UI still renders; alarm actions become no-ops.
  nativeModule = null;
}

export const isNativeAvailable = nativeModule !== null;

export default nativeModule;
