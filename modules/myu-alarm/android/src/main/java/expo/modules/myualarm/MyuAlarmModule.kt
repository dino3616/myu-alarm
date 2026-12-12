package expo.modules.myualarm

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import jp.dino3616.myualarm.AlarmScheduler
import jp.dino3616.myualarm.Prefs
import jp.dino3616.myualarm.StopCode

class MyuAlarmModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("MyuAlarm")

    Function("getSettings") {
      mapOf(
        "fadeSec" to Prefs.fadeSec(context),
        "vibAmp" to Prefs.vibAmp(context),
        "vibPattern" to Prefs.vibPattern(context),
        "earphoneOnly" to Prefs.earphoneOnly(context),
        "noEarphone" to Prefs.noEarphone(context),
        "guardEnabled" to Prefs.guardEnabled(context),
        "guardWindowMin" to Prefs.guardWindowMin(context),
        "guardInactivityMin" to Prefs.guardInactivityMin(context),
        "guardConfirmMode" to Prefs.guardConfirmMode(context),
      )
    }

    Function("setSettings") { settings: Map<String, Any> ->
      (settings["fadeSec"] as? Number)?.let { Prefs.put(context, Prefs.KEY_FADE_SEC, it.toInt()) }
      (settings["vibAmp"] as? Number)?.let { Prefs.put(context, Prefs.KEY_VIB_AMP, it.toInt()) }
      (settings["vibPattern"] as? Number)?.let {
        Prefs.put(context, Prefs.KEY_VIB_PATTERN, it.toInt())
      }
      (settings["earphoneOnly"] as? Boolean)?.let {
        Prefs.put(context, Prefs.KEY_EARPHONE_ONLY, it)
      }
      (settings["noEarphone"] as? Number)?.let {
        Prefs.put(context, Prefs.KEY_NO_EARPHONE, it.toInt())
      }
      (settings["guardEnabled"] as? Boolean)?.let {
        Prefs.put(context, Prefs.KEY_GUARD_ENABLED, it)
      }
      (settings["guardWindowMin"] as? Number)?.let {
        Prefs.put(context, Prefs.KEY_GUARD_WINDOW_MIN, it.toInt().coerceIn(1, 480))
      }
      (settings["guardInactivityMin"] as? Number)?.let {
        Prefs.put(context, Prefs.KEY_GUARD_INACTIVITY_MIN, it.toInt().coerceIn(1, 240))
      }
      (settings["guardConfirmMode"] as? Number)?.let {
        Prefs.put(context, Prefs.KEY_GUARD_CONFIRM_MODE, it.toInt().coerceIn(0, 1))
      }
    }

    Function("getState") {
      mapOf(
        "nextAlarmMillis" to Prefs.nextAlarm(context),
        "sessionId" to Prefs.session(context),
        "stopped" to Prefs.stopped(context),
        "ringing" to (!Prefs.stopped(context) && Prefs.session(context).isNotEmpty()),
        "guardWatchUntilMillis" to Prefs.guardWatchUntil(context),
        "guardLastActivityMillis" to Prefs.guardLastActivity(context),
      )
    }

    Function("getPermissions") {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
      mapOf(
        "notifications" to notificationsGranted(),
        "exactAlarm" to AlarmScheduler.canExact(context),
        "fullScreenIntent" to (
          Build.VERSION.SDK_INT < 34 || (nm?.canUseFullScreenIntent() ?: false)
          ),
        "batteryOptimizationIgnored" to (
          pm?.isIgnoringBatteryOptimizations(context.packageName) ?: false
          ),
      )
    }

    Function("scheduleAlarm") { triggerAtMillis: Long ->
      AlarmScheduler.scheduleMain(context, triggerAtMillis)
    }

    Function("scheduleTest") {
      AlarmScheduler.scheduleMain(context, System.currentTimeMillis() + 60_000L)
    }

    Function("cancelAlarm") {
      AlarmScheduler.cancelMain(context)
    }

    Function("verifyAndStop") { code: String ->
      val ok = StopCode.verify(Prefs.session(context), code)
      if (ok) AlarmScheduler.proofStop(context)
      ok
    }

    Function("confirmAwake") {
      AlarmScheduler.confirmAwake(context)
    }

    Function("emergencyStop") {
      AlarmScheduler.stopAll(context)
      AlarmScheduler.confirmAwake(context)
    }

    Function("openNotificationSettings") {
      val i = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      startSettings(i)
    }

    Function("openExactAlarmSettings") {
      if (Build.VERSION.SDK_INT >= 31) {
        startSettings(
          Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM)
            .setData(Uri.parse("package:${context.packageName}"))
        )
      }
    }

    Function("openFullScreenIntentSettings") {
      if (Build.VERSION.SDK_INT >= 34) {
        startSettings(
          Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
            .setData(Uri.parse("package:${context.packageName}"))
        )
      }
    }

    Function("requestBatteryOptimizationExemption") {
      startSettings(
        Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
          .setData(Uri.parse("package:${context.packageName}"))
      )
    }

    Function("openAppSettings") {
      startSettings(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
          .setData(Uri.parse("package:${context.packageName}"))
      )
    }
  }

  private fun notificationsGranted(): Boolean {
    if (Build.VERSION.SDK_INT < 33) {
      return NotificationManagerCompat.from(context).areNotificationsEnabled()
    }
    return ContextCompat.checkSelfPermission(
      context,
      Manifest.permission.POST_NOTIFICATIONS
    ) == PackageManager.PERMISSION_GRANTED
  }

  private fun startSettings(intent: Intent) {
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
      context.startActivity(intent)
    } catch (ignored: Exception) {
      // Some OEM builds lack these settings screens; app settings is the fallback.
      try {
        context.startActivity(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
      } catch (ignored2: Exception) {
      }
    }
  }
}
