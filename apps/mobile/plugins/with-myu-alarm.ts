// Config plugin: injects the alarm permissions and native components
// (full-screen RingActivity, foreground AlarmService, receivers)
// into the generated AndroidManifest during `expo prebuild`.
import { withAndroidManifest, withAppBuildGradle } from "@expo/config-plugins";
import type { ConfigPlugin } from "@expo/config-plugins";

// Source is TypeScript; Expo loads config plugins via require(), so this
// is compiled to plugins/dist/with-myu-alarm.js (gitignored) by
// `bun run build:plugin`, wired into eas-build-post-install.

const PERMISSIONS = [
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.USE_EXACT_ALARM",
  "android.permission.SCHEDULE_EXACT_ALARM",
  "android.permission.USE_FULL_SCREEN_INTENT",
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
  "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
  "android.permission.VIBRATE",
  "android.permission.WAKE_LOCK",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
  "android.permission.INTERNET",
];

type XmlNode = Record<string, any>;

function ensurePermission(manifest: XmlNode, name: string): void {
  manifest["uses-permission"] = manifest["uses-permission"] ?? [];
  const exists = manifest["uses-permission"].some((p: XmlNode) => p.$?.["android:name"] === name);
  if (!exists) {
    manifest["uses-permission"].push({ $: { "android:name": name } });
  }
}

function ensureComponent(
  application: XmlNode,
  tag: string,
  name: string,
  attrs: Record<string, string>,
  intentFilter?: XmlNode,
): void {
  application[tag] = application[tag] ?? [];
  const exists = application[tag].some((c: XmlNode) => c.$?.["android:name"] === name);
  if (exists) return;
  const component: XmlNode = { $: { "android:name": name, ...attrs } };
  if (intentFilter) {
    component["intent-filter"] = [intentFilter];
  }
  application[tag].push(component);
}

const withMyuAlarm: ConfigPlugin = (config) => {
  // The native module requires API 26+ (VibrationEffect amplitudes,
  // setPreferredDevice, notification channels), so raise the app minSdk.
  config = withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = cfg.modResults.contents.replace(
      /minSdkVersion\s+rootProject\.ext\.minSdkVersion/,
      "minSdkVersion 26",
    );
    return cfg;
  });

  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    for (const permission of PERMISSIONS) {
      ensurePermission(manifest, permission);
    }

    const application = manifest.application?.[0];
    if (!application) {
      throw new Error("withMyuAlarm: no <application> in AndroidManifest");
    }
    // Connection settings (server URL, encrypted device token) must
    // not ride along in Android auto-backup / device transfer.
    application.$ = (application.$ ?? {}) as typeof application.$;
    application.$["android:allowBackup"] = "false";

    ensureComponent(application, "activity", "jp.dino3616.myualarm.RingActivity", {
      "android:exported": "false",
      "android:excludeFromRecents": "true",
      "android:launchMode": "singleInstance",
      "android:showWhenLocked": "true",
      "android:turnScreenOn": "true",
    });

    ensureComponent(application, "service", "jp.dino3616.myualarm.AlarmService", {
      "android:exported": "false",
      "android:foregroundServiceType": "mediaPlayback",
    });

    // Snooze-guard watch service (activity observation after proof stop).
    const guardService = {
      $: {
        "android:name": "jp.dino3616.myualarm.GuardService",
        "android:exported": "false" as const,
        "android:foregroundServiceType": "specialUse",
      },
      property: [
        {
          $: {
            "android:name": "android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE",
            "android:value": "snooze_guard_activity_watch",
          },
        },
      ],
    };
    application.service = application.service ?? [];
    if (
      !application.service.some(
        (c: XmlNode) => c.$?.["android:name"] === guardService.$["android:name"],
      )
    ) {
      application.service.push(guardService);
    }

    // Resident service: low-frequency polling so みゅ can set alarms
    // while the app window is closed.
    const residentService = {
      $: {
        "android:name": "jp.dino3616.myualarm.ResidentService",
        "android:exported": "false" as const,
        "android:foregroundServiceType": "specialUse",
      },
      property: [
        {
          $: {
            "android:name": "android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE",
            "android:value": "remote_alarm_set_polling",
          },
        },
      ],
    };
    if (
      !application.service.some(
        (c: XmlNode) => c.$?.["android:name"] === residentService.$["android:name"],
      )
    ) {
      application.service.push(residentService);
    }

    ensureComponent(application, "receiver", "jp.dino3616.myualarm.AlarmReceiver", {
      "android:exported": "false",
    });

    ensureComponent(
      application,
      "receiver",
      "jp.dino3616.myualarm.BootReceiver",
      { "android:exported": "true" },
      {
        action: [{ $: { "android:name": "android.intent.action.BOOT_COMPLETED" } }],
      },
    );

    return cfg;
  });
};

export default withMyuAlarm;
