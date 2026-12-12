package jp.dino3616.myualarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, intent: Intent) {
    val id = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_ID)
    when (intent.action) {
      AlarmScheduler.ACTION_MAIN -> {
        // Legacy intents (pre-multi) carry no id: fire the next waiting.
        val target = id ?: AlarmStore.nextWaiting(c)?.id ?: return
        AlarmScheduler.fireAlarm(c, target)
      }
      AlarmScheduler.ACTION_GUARD -> {
        val target = id ?: AlarmStore.guarding(c)?.id ?: return
        AlarmScheduler.guardBackstopFired(c, target)
      }
      AlarmScheduler.ACTION_BACKUP -> {
        val target = id ?: AlarmStore.ringing(c)?.id ?: return
        AlarmScheduler.backupFired(c, target)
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
    // Resident polling recovers after reboot (force-stop excluded by OS).
    ResidentService.start(c)
    // Re-arm every alarm: waiting rescheduled, overdue fired,
    // ringing chase resumed, guard watch resumed or fired.
    AlarmScheduler.rescheduleAll(c)
  }
}
