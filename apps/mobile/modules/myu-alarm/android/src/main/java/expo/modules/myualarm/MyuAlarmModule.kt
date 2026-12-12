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
import jp.dino3616.myualarm.AlarmRecord
import jp.dino3616.myualarm.AlarmScheduler
import jp.dino3616.myualarm.AlarmStore
import jp.dino3616.myualarm.Prefs
import jp.dino3616.myualarm.ResidentService
import jp.dino3616.myualarm.CommandAuth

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
      val ringing = AlarmStore.ringing(context)
      val guarding = AlarmStore.guarding(context)
      mapOf(
        "nextAlarmMillis" to (AlarmStore.nextWaiting(context)?.triggerAt ?: 0L),
        "sessionId" to (ringing?.sessionId ?: ""),
        "stopped" to (ringing == null),
        "ringing" to (ringing != null),
        "guardWatchUntilMillis" to (guarding?.guardWatchUntil ?: 0L),
        "guardLastActivityMillis" to (guarding?.guardLastActivity ?: 0L),
      )
    }

    Function("getAlarms") {
      AlarmStore.all(context)
        .sortedWith(compareBy({ it.state == AlarmRecord.STATE_DONE }, { it.triggerAt }))
        .map { rec ->
          mapOf(
            "id" to rec.id,
            "hour" to rec.hour,
            "minute" to rec.minute,
            "triggerAtMillis" to rec.triggerAt,
            "fadeSec" to rec.fadeSec,
            "guardEnabled" to rec.guardEnabled,
            "guardWindowMin" to rec.guardWindowMin,
            "guardInactivityMin" to rec.guardInactivityMin,
            "enabled" to rec.enabled,
            "state" to rec.state,
            "sessionId" to rec.sessionId,
            "source" to rec.source,
          )
        }
    }

    Function("addAlarm") { cfg: Map<String, Any> ->
      val hour = (cfg["hour"] as? Number)?.toInt() ?: 0
      val minute = (cfg["minute"] as? Number)?.toInt() ?: 0
      val rec = AlarmScheduler.addAlarm(
        context, hour, minute,
        (cfg["fadeSec"] as? Number)?.toInt() ?: Prefs.fadeSec(context),
        (cfg["guardEnabled"] as? Boolean) ?: Prefs.guardEnabled(context),
        (cfg["guardWindowMin"] as? Number)?.toInt() ?: Prefs.guardWindowMin(context),
        (cfg["guardInactivityMin"] as? Number)?.toInt() ?: Prefs.guardInactivityMin(context),
        (cfg["source"] as? String) ?: "manual",
      )
      rec.id
    }

    Function("deleteAlarm") { id: String ->
      AlarmScheduler.deleteAlarm(context, id)
    }

    Function("setAlarmEnabled") { id: String, enabled: Boolean ->
      AlarmScheduler.setEnabled(context, id, enabled)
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

    // Signed stop (deep link myualarm://stop?session&nonce&ts&sig).
    // There is no manual stop code anymore: with asymmetric signing
    // the app cannot verify a short code offline.
    Function("verifySignedStop") { session: String, nonce: String, ts: Long, sig: String ->
      val ringing = AlarmStore.ringing(context)?.sessionId
      val ok = ringing != null && ringing == session &&
        CommandAuth.verifyStop(session, nonce, ts, sig)
      if (ok) AlarmScheduler.proofStop(context)
      ok
    }

    Function("getRemoteConfig") {
      mapOf(
        "serverUrl" to Prefs.serverUrl(context),
        // The device token itself never crosses into JS; only whether
        // one is stored (it is Keystore-encrypted at rest in Prefs).
        "hasDeviceToken" to Prefs.deviceToken(context).isNotEmpty(),
        "residentEnabled" to Prefs.residentEnabled(context),
        "lastPollAtMillis" to Prefs.lastPollAt(context),
        "lastPollStatus" to Prefs.lastPollStatus(context),
      )
    }

    Function("setRemoteConfig") { cfg: Map<String, Any> ->
      (cfg["serverUrl"] as? String)?.let { Prefs.put(context, Prefs.KEY_SERVER_URL, it.trim()) }
      (cfg["deviceToken"] as? String)?.let { if (it.isNotBlank()) Prefs.putDeviceToken(context, it.trim()) }
      (cfg["residentEnabled"] as? Boolean)?.let {
        Prefs.put(context, Prefs.KEY_RESIDENT_ENABLED, it)
        if (it) ResidentService.start(context) else ResidentService.stop(context)
      }
    }

    Function("startResident") {
      // Also re-arms all alarms (migration after reinstall, etc.).
      AlarmScheduler.rescheduleAll(context)
      ResidentService.start(context)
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
