import { requireNativeModule } from "expo-modules-core";

import type { AlarmSettings } from "../../../src/alarmSettings";

export interface AlarmState {
  nextAlarmMillis: number;
  sessionId: string;
  stopped: boolean;
  ringing: boolean;
  guardWatchUntilMillis: number;
  guardLastActivityMillis: number;
}

export interface PermissionState {
  notifications: boolean;
  exactAlarm: boolean;
  fullScreenIntent: boolean;
  batteryOptimizationIgnored: boolean;
}

interface MyuAlarmNativeModule {
  getSettings(): AlarmSettings;
  setSettings(settings: AlarmSettings): void;
  getState(): AlarmState;
  getPermissions(): PermissionState;
  scheduleAlarm(triggerAtMillis: number): void;
  scheduleTest(): void;
  cancelAlarm(): void;
  verifyAndStop(code: string): boolean;
  confirmAwake(): void;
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
  // Web preview / Expo Go: the native alarm core is unavailable.
  // The settings UI still renders; alarm actions become no-ops.
  nativeModule = null;
}

export const isNativeAvailable = nativeModule !== null;

export default nativeModule;
