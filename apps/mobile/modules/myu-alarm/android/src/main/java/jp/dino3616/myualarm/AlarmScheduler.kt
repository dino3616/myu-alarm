package jp.dino3616.myualarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build

/**
 * Scheduling for multiple independent alarms.
 *
 * Conflict rules (also in docs/design.md §9):
 * - Only one alarm rings at a time (one service, one proof session).
 *   An alarm that comes due while another is ringing becomes
 *   `queued`; the moment the ringing one is proof-stopped, the
 *   queued one rings immediately with a fresh session (its proof is
 *   not waived by the previous one).
 * - An alarm that comes due during another alarm's guard watch
 *   interrupts the guard and rings. The interrupted guard is
 *   complete (the user is being woken again anyway); the new
 *   alarm's own guard applies after its proof.
 * - Adding an alarm for a time that already has an enabled waiting
 *   alarm updates that alarm's fade/guard instead of duplicating.
 * - Fail-safe unchanged: backups/chase per ringing alarm never run
 *   out until proof stop.
 */
object AlarmScheduler {
  const val ACTION_MAIN = "jp.dino3616.myualarm.MAIN"
  const val ACTION_BACKUP = "jp.dino3616.myualarm.BACKUP"
  const val ACTION_GUARD = "jp.dino3616.myualarm.GUARD"
  const val EXTRA_ALARM_ID = "alarm_id"

  const val MAX_ALARMS = 20
  private const val SLOT_MAIN = 0
  private const val SLOT_BACKUP_BASE = 1 // 1,2,3
  private const val SLOT_GUARD = 4

  private fun requestCode(alarmId: String, slot: Int): Int =
    ((alarmId.hashCode() and 0x1fffffff) shl 3) or slot

  private fun pending(c: Context, action: String, alarmId: String, slot: Int): PendingIntent {
    val i = Intent(c, AlarmReceiver::class.java)
      .setAction(action)
      .setData(Uri.parse("myualarm://alarm/$alarmId/$slot"))
      .putExtra(EXTRA_ALARM_ID, alarmId)
    return PendingIntent.getBroadcast(
      c, requestCode(alarmId, slot), i,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  fun canExact(c: Context): Boolean {
    if (Build.VERSION.SDK_INT < 31) return true
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
    return am.canScheduleExactAlarms()
  }

  fun addAlarm(
    c: Context,
    hour: Int,
    minute: Int,
    fadeSec: Int,
    guardEnabled: Boolean,
    guardWindowMin: Int,
    guardInactivityMin: Int,
    source: String,
  ): AlarmRecord {
    val alarms = AlarmStore.all(c)
    val existing = alarms.firstOrNull {
      it.enabled && it.state == AlarmRecord.STATE_WAITING &&
        it.hour == hour && it.minute == minute
    }
    if (existing != null) {
      existing.fadeSec = fadeSec
      existing.guardEnabled = guardEnabled
      existing.guardWindowMin = guardWindowMin
      existing.guardInactivityMin = guardInactivityMin
      existing.triggerAt = RemoteClient.nextTrigger(hour, minute)
      existing.guardOrigin = false
      existing.guardWatchUntil = 0L
      existing.source = source
      AlarmStore.save(c, alarms)
      scheduleRecord(c, existing)
      return existing
    }
    // Cap total alarms: an unauthenticated deep link (or a buggy
    // client) must not grow the list without bound.
    val active = alarms.count { it.state == AlarmRecord.STATE_WAITING || it.state == AlarmRecord.STATE_QUEUED }
    if (active >= MAX_ALARMS) {
      return alarms.first { it.state == AlarmRecord.STATE_WAITING || it.state == AlarmRecord.STATE_QUEUED }
    }
    val rec = AlarmRecord(
      id = AlarmStore.newId(),
      hour = hour,
      minute = minute,
      triggerAt = RemoteClient.nextTrigger(hour, minute),
      fadeSec = fadeSec,
      guardEnabled = guardEnabled,
      guardWindowMin = guardWindowMin,
      guardInactivityMin = guardInactivityMin,
      source = source,
    )
    alarms.add(rec)
    AlarmStore.save(c, alarms)
    scheduleRecord(c, rec)
    return rec
  }

  fun addAlarmAt(c: Context, triggerAtMillis: Long, source: String): AlarmRecord {
    val alarms = AlarmStore.all(c)
    val cal = java.util.Calendar.getInstance().apply { timeInMillis = triggerAtMillis }
    val rec = AlarmRecord(
      id = AlarmStore.newId(),
      hour = cal.get(java.util.Calendar.HOUR_OF_DAY),
      minute = cal.get(java.util.Calendar.MINUTE),
      triggerAt = triggerAtMillis,
      fadeSec = Prefs.fadeSec(c),
      guardEnabled = Prefs.guardEnabled(c),
      guardWindowMin = Prefs.guardWindowMin(c),
      guardInactivityMin = Prefs.guardInactivityMin(c),
      source = source,
    )
    alarms.add(rec)
    AlarmStore.save(c, alarms)
    scheduleRecord(c, rec)
    return rec
  }

  fun scheduleRecord(c: Context, rec: AlarmRecord) {
    if (!rec.enabled || rec.state != AlarmRecord.STATE_WAITING) return
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val show = c.packageManager.getLaunchIntentForPackage(c.packageName)
    val showPi = PendingIntent.getActivity(
      c, 0, show,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    try {
      am.setAlarmClock(
        AlarmManager.AlarmClockInfo(rec.triggerAt, showPi),
        pending(c, ACTION_MAIN, rec.id, SLOT_MAIN)
      )
    } catch (e: SecurityException) {
      am.setAndAllowWhileIdle(
        AlarmManager.RTC_WAKEUP, rec.triggerAt,
        pending(c, ACTION_MAIN, rec.id, SLOT_MAIN)
      )
    }
  }

  fun deleteAlarm(c: Context, id: String): Boolean {
    val alarms = AlarmStore.all(c)
    val rec = alarms.firstOrNull { it.id == id } ?: return false
    cancelRecordIntents(c, rec)
    val wasRinging = rec.state == AlarmRecord.STATE_RINGING
    val wasGuarding = rec.state == AlarmRecord.STATE_GUARDING
    alarms.remove(rec)
    AlarmStore.save(c, alarms)
    if (wasRinging) {
      stopRingService(c)
      fireNextQueued(c)
    }
    if (wasGuarding) GuardService.stop(c)
    return true
  }

  fun deleteByTime(c: Context, hour: Int, minute: Int): Int {
    val ids = AlarmStore.all(c)
      .filter { it.hour == hour && it.minute == minute && AlarmStates.isDeletableByTime(it.state) }
      .map { it.id }
    ids.forEach { deleteAlarm(c, it) }
    return ids.size
  }

  fun setEnabled(c: Context, id: String, enabled: Boolean): Boolean {
    val alarms = AlarmStore.all(c)
    val rec = alarms.firstOrNull { it.id == id } ?: return false
    if (rec.state != AlarmRecord.STATE_WAITING) return false
    rec.enabled = enabled
    if (enabled && rec.triggerAt <= System.currentTimeMillis()) {
      rec.triggerAt = RemoteClient.nextTrigger(rec.hour, rec.minute)
    }
    AlarmStore.save(c, alarms)
    if (enabled) scheduleRecord(c, rec) else cancelRecordIntents(c, rec)
    return true
  }

  fun disableByTime(c: Context, hour: Int, minute: Int): Int {
    val ids = AlarmStore.all(c)
      .filter { it.hour == hour && it.minute == minute && it.state == AlarmRecord.STATE_WAITING }
      .map { it.id }
    ids.forEach { setEnabled(c, it, false) }
    return ids.size
  }

  private fun cancelRecordIntents(c: Context, rec: AlarmRecord) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    am.cancel(pending(c, ACTION_MAIN, rec.id, SLOT_MAIN))
    for (slot in SLOT_BACKUP_BASE..SLOT_BACKUP_BASE + 2) {
      am.cancel(pending(c, ACTION_BACKUP, rec.id, slot))
    }
    am.cancel(pending(c, ACTION_GUARD, rec.id, SLOT_GUARD))
  }

  fun fireAlarm(c: Context, id: String) {
    val alarms = AlarmStore.all(c)
    val rec = alarms.firstOrNull { it.id == id } ?: return
    if (!rec.enabled || rec.state == AlarmRecord.STATE_DONE) return
    val ringing = alarms.firstOrNull { it.state == AlarmRecord.STATE_RINGING }
    when {
      ringing != null && ringing.id != rec.id -> {
        rec.state = AlarmRecord.STATE_QUEUED
        AlarmStore.save(c, alarms)
      }
      else -> {
        alarms.filter { it.state == AlarmRecord.STATE_GUARDING && it.id != rec.id }
          .forEach {
            it.state = AlarmRecord.STATE_DONE
            it.guardWatchUntil = 0L
            it.guardOrigin = false
            cancelRecordIntents(c, it)
          }
        GuardService.stop(c)
        rec.state = AlarmRecord.STATE_RINGING
        rec.sessionId = CommandAuth.newSessionId()
        rec.ringStart = System.currentTimeMillis()
        // A guard re-ring keeps the original window end (proofStop
        // must not extend it); a scheduled ring starts clean.
        if (!rec.guardOrigin) rec.guardWatchUntil = 0L
        AlarmStore.save(c, alarms)
        scheduleBackups(c, rec)
        AlarmReceiver.startRinging(c)
      }
    }
  }

  private fun fireNextQueued(c: Context) {
    val next = AlarmStore.queued(c).firstOrNull() ?: return
    fireAlarm(c, next.id)
  }

  fun scheduleBackups(c: Context, rec: AlarmRecord) {
    val now = System.currentTimeMillis()
    scheduleBackupAt(c, rec.id, now + 5 * 60_000L, SLOT_BACKUP_BASE)
    scheduleBackupAt(c, rec.id, now + 10 * 60_000L, SLOT_BACKUP_BASE + 1)
    scheduleBackupAt(c, rec.id, now + 15 * 60_000L, SLOT_BACKUP_BASE + 2)
  }

  fun backupFired(c: Context, id: String) {
    val alarms = AlarmStore.all(c)
    val rec = alarms.firstOrNull { it.id == id } ?: return
    when (rec.state) {
      AlarmRecord.STATE_RINGING -> {
        rec.chaseSlot = (rec.chaseSlot + 1) % 3
        AlarmStore.save(c, alarms)
        scheduleBackupAt(
          c, rec.id, System.currentTimeMillis() + 15 * 60_000L,
          SLOT_BACKUP_BASE + rec.chaseSlot
        )
        AlarmReceiver.startRinging(c)
      }
      AlarmRecord.STATE_WAITING, AlarmRecord.STATE_QUEUED -> fireAlarm(c, id)
      else -> Unit
    }
  }

  private fun scheduleBackupAt(c: Context, alarmId: String, at: Long, slot: Int) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    try {
      am.setExactAndAllowWhileIdle(
        AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_BACKUP, alarmId, slot)
      )
    } catch (e: SecurityException) {
      am.setAndAllowWhileIdle(
        AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_BACKUP, alarmId, slot)
      )
    }
  }

  /** Returns true when a ringing record was actually proof-stopped. */
  fun proofStop(c: Context): Boolean {
    val alarms = AlarmStore.all(c)
    val rec = alarms.firstOrNull { it.state == AlarmRecord.STATE_RINGING } ?: return false
    cancelRecordIntents(c, rec)
    rec.sessionId = ""
    val queued = alarms.filter { it.state == AlarmRecord.STATE_QUEUED }
      .minByOrNull { it.triggerAt }
    if (queued != null) {
      rec.state = AlarmRecord.STATE_DONE
      rec.guardWatchUntil = 0L
      rec.guardOrigin = false
      AlarmStore.save(c, alarms)
      stopRingService(c)
      fireAlarm(c, queued.id)
      return true
    }
    val now = System.currentTimeMillis()
    // The window end is fixed at the first proof; a proof after a
    // guard re-ring keeps the original end instead of extending
    // monitoring by another full window (2026-12-14 regression).
    val watchUntil = AlarmStates.guardWatchUntilAfterProof(
      now, rec.guardWindowMin, rec.guardOrigin, rec.guardWatchUntil
    )
    if (rec.guardEnabled && watchUntil > now) {
      rec.state = AlarmRecord.STATE_GUARDING
      rec.guardWatchUntil = watchUntil
      rec.guardLastActivity = now
      AlarmStore.save(c, alarms)
      stopRingService(c)
      GuardService.start(c)
      scheduleGuardBackstop(c, rec)
    } else {
      rec.state = AlarmRecord.STATE_DONE
      rec.guardWatchUntil = 0L
      rec.guardOrigin = false
      AlarmStore.save(c, alarms)
      stopRingService(c)
    }
    return true
  }

  fun scheduleGuardBackstop(c: Context, rec: AlarmRecord) {
    if (rec.guardWatchUntil == 0L) return
    val at = minOf(
      rec.guardLastActivity + rec.guardInactivityMin * 60_000L,
      rec.guardWatchUntil
    )
    val am = c.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    try {
      am.setExactAndAllowWhileIdle(
        AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_GUARD, rec.id, SLOT_GUARD)
      )
    } catch (e: SecurityException) {
      am.setAndAllowWhileIdle(
        AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_GUARD, rec.id, SLOT_GUARD)
      )
    }
  }

  fun guardBackstopFired(c: Context, id: String) {
    val alarms = AlarmStore.all(c)
    val rec = alarms.firstOrNull { it.id == id } ?: return
    if (rec.state != AlarmRecord.STATE_GUARDING) return
    val now = System.currentTimeMillis()
    when {
      now >= rec.guardWatchUntil -> confirmAwake(c)
      now - rec.guardLastActivity >= rec.guardInactivityMin * 60_000L -> fireGuard(c, rec.id)
      else -> scheduleGuardBackstop(c, rec)
    }
  }

  fun fireGuard(c: Context, id: String) {
    val alarms = AlarmStore.all(c)
    val rec = alarms.firstOrNull { it.id == id } ?: return
    if (rec.state != AlarmRecord.STATE_GUARDING) return
    rec.state = AlarmRecord.STATE_WAITING
    // Mark the re-ring as guard-originated and keep the original
    // window end: confirm-awake may end this ring, and the next
    // proof must not extend the window. See AlarmStates.
    rec.guardOrigin = true
    AlarmStore.save(c, alarms)
    GuardService.stop(c)
    fireAlarm(c, id)
  }

  /**
   * 起床確定: end the 二度寝 guard. Targets GUARDING records and a
   * guard-originated RINGING record; a normal ringing/waiting alarm
   * is never touched. Used by the in-app button, window survival,
   * emergency stop, and the signed remote confirm-awake command.
   * Returns how many records were ended (0 = no guard state), so
   * the ack report can state it instead of implying success.
   */
  fun confirmAwake(c: Context): Int {
    val alarms = AlarmStore.all(c)
    var applied = 0
    var stoppedRinging = false
    alarms.filter { AlarmStates.isConfirmAwakeTarget(it.state, it.guardOrigin) }
      .forEach {
        if (it.state == AlarmRecord.STATE_RINGING) stoppedRinging = true
        it.state = AlarmRecord.STATE_DONE
        it.sessionId = ""
        it.guardWatchUntil = 0L
        it.guardOrigin = false
        cancelRecordIntents(c, it)
        applied++
      }
    if (applied > 0) AlarmStore.save(c, alarms)
    GuardService.stop(c)
    if (stoppedRinging) {
      stopRingService(c)
      // A queued alarm is a separate wake-up; its proof is not
      // waived by confirming this guard away.
      fireNextQueued(c)
    }
    return applied
  }

  fun stopAll(c: Context) {
    val alarms = AlarmStore.all(c)
    alarms.forEach {
      when (it.state) {
        AlarmRecord.STATE_RINGING, AlarmRecord.STATE_QUEUED -> {
          it.state = AlarmRecord.STATE_DONE
          it.sessionId = ""
          it.guardWatchUntil = 0L
          it.guardOrigin = false
          cancelRecordIntents(c, it)
        }
      }
    }
    AlarmStore.save(c, alarms)
    stopRingService(c)
  }

  private fun stopRingService(c: Context) {
    val svc = Intent(c, AlarmService::class.java).setAction(AlarmService.ACTION_STOP)
    runCatching { c.startService(svc) }
  }

  fun rescheduleAll(c: Context) {
    val alarms = AlarmStore.all(c)
    val now = System.currentTimeMillis()
    var toFire: AlarmRecord? = null
    for (rec in alarms.sortedBy { it.triggerAt }) {
      when (rec.state) {
        AlarmRecord.STATE_WAITING -> {
          if (!rec.enabled) continue
          if (rec.triggerAt > now) scheduleRecord(c, rec)
          else if (toFire == null) toFire = rec
          else rec.state = AlarmRecord.STATE_QUEUED
        }
        AlarmRecord.STATE_QUEUED -> if (toFire == null) toFire = rec
        AlarmRecord.STATE_RINGING -> {
          scheduleBackups(c, rec)
          AlarmReceiver.startRinging(c)
        }
        AlarmRecord.STATE_GUARDING -> {
          when {
            now >= rec.guardWatchUntil &&
              now - rec.guardLastActivity >= rec.guardInactivityMin * 60_000L -> {
              if (toFire == null) {
                rec.state = AlarmRecord.STATE_WAITING
                rec.guardOrigin = true
                toFire = rec
              }
            }
            now >= rec.guardWatchUntil -> {
              rec.state = AlarmRecord.STATE_DONE
              rec.guardWatchUntil = 0L
              rec.guardOrigin = false
            }
            else -> {
              GuardService.start(c)
              scheduleGuardBackstop(c, rec)
            }
          }
        }
      }
    }
    AlarmStore.save(c, alarms)
    toFire?.let { fireAlarm(c, it.id) }
  }

  fun scheduleMain(c: Context, triggerAtMillis: Long) {
    addAlarmAt(c, triggerAtMillis, "legacy")
  }

  fun cancelMain(c: Context) {
    AlarmStore.nextWaiting(c)?.let { deleteAlarm(c, it.id) }
  }
}
