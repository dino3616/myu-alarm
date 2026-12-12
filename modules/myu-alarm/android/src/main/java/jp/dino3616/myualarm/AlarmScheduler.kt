package jp.dino3616.myualarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

object AlarmScheduler {
  const val ACTION_MAIN = "jp.dino3616.myualarm.MAIN"
  const val ACTION_BACKUP = "jp.dino3616.myualarm.BACKUP"
  const val ACTION_GUARD = "jp.dino3616.myualarm.GUARD"

  private const val RC_MAIN = 100
  private val RC_BACKUPS = intArrayOf(101, 102, 103)
  private const val RC_GUARD = 110

  private fun pending(c: Context, action: String, rc: Int): PendingIntent {
    val i = Intent(c, AlarmReceiver::class.java).setAction(action)
    return PendingIntent.getBroadcast(
      c, rc, i,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  fun canExact(c: Context): Boolean {
    if (Build.VERSION.SDK_INT < 31) return true
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
    return am.canScheduleExactAlarms()
  }

  /** Schedule the main wake-up alarm. Clears any previous session/stopped state. */
  fun scheduleMain(c: Context, triggerAtMillis: Long) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    cancelBackups(c)
    confirmAwake(c)
    Prefs.put(c, Prefs.KEY_NEXT_ALARM, triggerAtMillis)
    Prefs.put(c, Prefs.KEY_SESSION, "")
    Prefs.put(c, Prefs.KEY_STOPPED, false)
    val show = c.packageManager.getLaunchIntentForPackage(c.packageName)
    val showPi = PendingIntent.getActivity(
      c, 0, show,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    try {
      am.setAlarmClock(
        AlarmManager.AlarmClockInfo(triggerAtMillis, showPi),
        pending(c, ACTION_MAIN, RC_MAIN)
      )
    } catch (e: SecurityException) {
      am.setAndAllowWhileIdle(
        AlarmManager.RTC_WAKEUP, triggerAtMillis,
        pending(c, ACTION_MAIN, RC_MAIN)
      )
    }
  }

  fun cancelMain(c: Context) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
    am?.cancel(pending(c, ACTION_MAIN, RC_MAIN))
    cancelBackups(c)
    confirmAwake(c)
    Prefs.put(c, Prefs.KEY_NEXT_ALARM, 0L)
    Prefs.put(c, Prefs.KEY_STOPPED, true)
    Prefs.put(c, Prefs.KEY_SESSION, "")
  }

  /**
   * Backups at +5/+10/+15 minutes. Each backup that fires while not
   * proof-stopped schedules another one +15 min out, so the chase
   * never runs out (see AlarmReceiver).
   */
  fun scheduleBackups(c: Context) {
    val now = System.currentTimeMillis()
    scheduleBackupAt(c, now + 5 * 60_000L, RC_BACKUPS[0])
    scheduleBackupAt(c, now + 10 * 60_000L, RC_BACKUPS[1])
    scheduleBackupAt(c, now + 15 * 60_000L, RC_BACKUPS[2])
  }

  fun scheduleChaseBackup(c: Context) {
    val now = System.currentTimeMillis()
    val rc = 200 + ((now / 60_000L) % 50).toInt()
    scheduleBackupAt(c, now + 15 * 60_000L, rc)
  }

  private fun scheduleBackupAt(c: Context, at: Long, rc: Int) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    try {
      am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_BACKUP, rc))
    } catch (e: SecurityException) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_BACKUP, rc))
    }
  }

  fun cancelBackups(c: Context) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    for (rc in RC_BACKUPS) am.cancel(pending(c, ACTION_BACKUP, rc))
    for (rc in 200 until 250) am.cancel(pending(c, ACTION_BACKUP, rc))
  }

  /**
   * Snooze guard (activity-observation based): after a proof stop,
   * watch for actual phone use during the watch window. Inactivity
   * reaching the threshold inside the window rings again with a
   * fresh session. See GuardService.
   */
  fun startGuardWatch(c: Context) {
    if (!Prefs.guardEnabled(c)) return
    val now = System.currentTimeMillis()
    Prefs.put(c, Prefs.KEY_GUARD_WATCH_UNTIL, now + Prefs.guardWindowMin(c) * 60_000L)
    Prefs.put(c, Prefs.KEY_GUARD_LAST_ACTIVITY, now)
    GuardService.start(c)
    scheduleGuardBackstop(c)
  }

  /** Exact-alarm backstop in case GuardService is killed. */
  fun scheduleGuardBackstop(c: Context) {
    val watchUntil = Prefs.guardWatchUntil(c)
    if (watchUntil == 0L) return
    val last = Prefs.guardLastActivity(c)
    val at = minOf(last + Prefs.guardInactivityMin(c) * 60_000L, watchUntil)
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    try {
      am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_GUARD, RC_GUARD))
    } catch (e: SecurityException) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_GUARD, RC_GUARD))
    }
  }

  /** Guard fired: ring again, fresh session, proof required again. */
  fun fireGuard(c: Context) {
    Prefs.put(c, Prefs.KEY_GUARD_WATCH_UNTIL, 0L)
    Prefs.put(c, Prefs.KEY_SESSION, StopCode.newSessionId())
    Prefs.put(c, Prefs.KEY_STOPPED, false)
    Prefs.put(c, Prefs.KEY_RING_START, System.currentTimeMillis())
    scheduleBackups(c)
    AlarmReceiver.startRinging(c)
  }

  /** Wake-up complete / user confirmed awake: disarm the guard. */
  fun confirmAwake(c: Context) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
    am?.cancel(pending(c, ACTION_GUARD, RC_GUARD))
    Prefs.put(c, Prefs.KEY_GUARD_WATCH_UNTIL, 0L)
    GuardService.stop(c)
  }

  /** Proof stop: stop ringing, then enter the guard watch window. */
  fun proofStop(c: Context) {
    stopAll(c)
    startGuardWatch(c)
  }

  /** Emergency stop: clear state, cancel chase and guard, stop service. */
  fun stopAll(c: Context) {
    Prefs.put(c, Prefs.KEY_STOPPED, true)
    Prefs.put(c, Prefs.KEY_SESSION, "")
    cancelBackups(c)
    val svc = Intent(c, AlarmService::class.java).setAction(AlarmService.ACTION_STOP)
    c.startService(svc)
  }
}
