package jp.dino3616.myualarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, intent: Intent) {
    when (intent.action) {
      AlarmScheduler.ACTION_MAIN -> {
        Prefs.put(c, Prefs.KEY_SESSION, StopCode.newSessionId())
        Prefs.put(c, Prefs.KEY_STOPPED, false)
        Prefs.put(c, Prefs.KEY_RING_START, System.currentTimeMillis())
        Prefs.put(c, Prefs.KEY_NEXT_ALARM, 0L)
        AlarmScheduler.scheduleBackups(c)
        startRinging(c)
      }
      AlarmScheduler.ACTION_GUARD -> {
        // Backstop check (GuardService normally handles this first).
        val now = System.currentTimeMillis()
        val watchUntil = Prefs.guardWatchUntil(c)
        when {
          watchUntil == 0L -> Unit
          now >= watchUntil -> AlarmScheduler.confirmAwake(c)
          now - Prefs.guardLastActivity(c) >= Prefs.guardInactivityMin(c) * 60_000L ->
            AlarmScheduler.fireGuard(c)
          else -> AlarmScheduler.scheduleGuardBackstop(c)
        }
      }
      AlarmScheduler.ACTION_BACKUP -> {
        if (Prefs.stopped(c)) return // proof stop already done
        if (Prefs.session(c).isEmpty()) {
          Prefs.put(c, Prefs.KEY_SESSION, StopCode.newSessionId())
          Prefs.put(c, Prefs.KEY_RING_START, System.currentTimeMillis())
        }
        // Keep the chase alive indefinitely until proof stop.
        AlarmScheduler.scheduleChaseBackup(c)
        startRinging(c)
      }
    }
  }

  companion object {
    fun startRinging(c: Context) {
      val svc = Intent(c, AlarmService::class.java).setAction(AlarmService.ACTION_START)
      if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(svc) else c.startService(svc)
    }
  }
}

class BootReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
    val next = Prefs.nextAlarm(c)
    val now = System.currentTimeMillis()
    val watchUntil = Prefs.guardWatchUntil(c)
    if (watchUntil > now) {
      // Resume the snooze-guard watch after reboot. Boot itself is
      // not user activity, so the inactivity clock keeps running.
      GuardService.start(c)
      AlarmScheduler.scheduleGuardBackstop(c)
    } else if (watchUntil in 1..now && Prefs.stopped(c)) {
      AlarmScheduler.fireGuard(c)
    }
    if (next > now) {
      AlarmScheduler.scheduleMain(c, next)
    } else if (!Prefs.stopped(c) && Prefs.session(c).isNotEmpty()) {
      // Was ringing (or due) and never proof-stopped: resume the chase.
      AlarmScheduler.scheduleBackups(c)
      AlarmReceiver.startRinging(c)
    }
  }
}
