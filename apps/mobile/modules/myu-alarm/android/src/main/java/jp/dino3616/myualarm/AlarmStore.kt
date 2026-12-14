package jp.dino3616.myualarm

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom

/**
 * Multiple alarms, persisted as JSON in SharedPreferences.
 *
 * Each Alarm is an independent object (OOUI): its own time, fade and
 * guard settings snapshot, and its own state machine
 * (waiting -> ringing -> guarding -> done, plus queued when another
 * alarm is already ringing). Global settings (vibration, earphone)
 * stay global; fade/guard are captured per alarm at creation so a
 * remote set for 2:00 cannot silently change the 8:00 alarm.
 *
 * Migration: the pre-multi version stored a single alarm in flat
 * preference keys (next_alarm / session / guard_*). On first access
 * those are folded into one Alarm record, and the flat keys keep
 * being written as a mirror of the active/next alarm so a downgrade
 * still sees something sane. Connection settings (server URL /
 * device token) are untouched, so reinstalling over the old APK
 * keeps the みゅ connection.
 */
data class AlarmRecord(
  val id: String,
  var hour: Int,
  var minute: Int,
  var triggerAt: Long,
  var fadeSec: Int,
  var guardEnabled: Boolean,
  var guardWindowMin: Int,
  var guardInactivityMin: Int,
  var enabled: Boolean = true,
  var state: String = STATE_WAITING,
  var sessionId: String = "",
  var ringStart: Long = 0L,
  var guardWatchUntil: Long = 0L,
  var guardLastActivity: Long = 0L,
  /**
   * True while this record is ringing (or queued) because the 二度寝
   * guard re-rang it, as opposed to its scheduled time. This is what
   * lets a signed confirm-awake command end a guard re-ring without
   * ever being able to stop a normal ringing alarm, and what keeps
   * the original guard window end across re-rings (proofStop must
   * not extend it). See docs/adr-0003-guard-remote-exit.md.
   */
  var guardOrigin: Boolean = false,
  var chaseSlot: Int = 0,
  val createdAt: Long = System.currentTimeMillis(),
  var source: String = "manual",
) {
  fun toJson(): JSONObject = JSONObject().apply {
    put("id", id)
    put("hour", hour)
    put("minute", minute)
    put("triggerAt", triggerAt)
    put("fadeSec", fadeSec)
    put("guardEnabled", guardEnabled)
    put("guardWindowMin", guardWindowMin)
    put("guardInactivityMin", guardInactivityMin)
    put("enabled", enabled)
    put("state", state)
    put("sessionId", sessionId)
    put("ringStart", ringStart)
    put("guardWatchUntil", guardWatchUntil)
    put("guardLastActivity", guardLastActivity)
    put("guardOrigin", guardOrigin)
    put("chaseSlot", chaseSlot)
    put("createdAt", createdAt)
    put("source", source)
  }

  companion object {
    const val STATE_WAITING = "waiting"
    const val STATE_QUEUED = "queued"
    const val STATE_RINGING = "ringing"
    const val STATE_GUARDING = "guarding"
    const val STATE_DONE = "done"

    fun fromJson(o: JSONObject): AlarmRecord = AlarmRecord(
      id = o.getString("id"),
      hour = o.optInt("hour", 0),
      minute = o.optInt("minute", 0),
      triggerAt = o.optLong("triggerAt", 0L),
      fadeSec = o.optInt("fadeSec", 30),
      guardEnabled = o.optBoolean("guardEnabled", true),
      guardWindowMin = o.optInt("guardWindowMin", 60),
      guardInactivityMin = o.optInt("guardInactivityMin", 15),
      enabled = o.optBoolean("enabled", true),
      state = o.optString("state", STATE_WAITING),
      sessionId = o.optString("sessionId", ""),
      ringStart = o.optLong("ringStart", 0L),
      guardWatchUntil = o.optLong("guardWatchUntil", 0L),
      guardLastActivity = o.optLong("guardLastActivity", 0L),
      // Absent in records written before guardOrigin existed: a
      // ringing record from then is treated as a normal alarm, so
      // confirm-awake cannot stop it (fail-safe direction).
      guardOrigin = o.optBoolean("guardOrigin", false),
      chaseSlot = o.optInt("chaseSlot", 0),
      createdAt = o.optLong("createdAt", 0L),
      source = o.optString("source", "manual"),
    )
  }
}

object AlarmStore {
  private const val KEY_ALARMS = "alarms_json"
  private const val KEY_MIGRATED = "alarms_migrated_v1"
  private val lock = Any()
  private val ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray()

  fun newId(): String {
    val r = SecureRandom()
    return buildString(8) { repeat(8) { append(ID_ALPHABET[r.nextInt(ID_ALPHABET.size)]) } }
  }

  /** All alarms, migrating the legacy single alarm on first access. */
  fun all(c: Context): MutableList<AlarmRecord> = synchronized(lock) {
    ensureMigratedLocked(c)
    readLocked(c)
  }

  fun save(c: Context, alarms: List<AlarmRecord>) {
    synchronized(lock) {
      // Prune long-finished alarms so the list stays readable; keep
      // the most recent few done ones for the UI history feel.
      val done = alarms.filter { it.state == AlarmRecord.STATE_DONE }
        .sortedByDescending { it.triggerAt }
      val keepDone = done.take(5).map { it.id }.toSet()
      val kept = alarms.filter { it.state != AlarmRecord.STATE_DONE || it.id in keepDone }
      val arr = JSONArray()
      kept.forEach { arr.put(it.toJson()) }
      Prefs.put(c, KEY_ALARMS, arr.toString())
      mirrorLegacyLocked(c, kept)
    }
  }

  fun byId(c: Context, id: String?): AlarmRecord? =
    if (id.isNullOrEmpty()) null else all(c).firstOrNull { it.id == id }

  fun ringing(c: Context): AlarmRecord? =
    all(c).firstOrNull { it.state == AlarmRecord.STATE_RINGING }

  fun guarding(c: Context): AlarmRecord? =
    all(c).firstOrNull { it.state == AlarmRecord.STATE_GUARDING }

  fun queued(c: Context): List<AlarmRecord> =
    all(c).filter { it.state == AlarmRecord.STATE_QUEUED }.sortedBy { it.triggerAt }

  fun nextWaiting(c: Context): AlarmRecord? =
    all(c).filter { it.enabled && it.state == AlarmRecord.STATE_WAITING }
      .minByOrNull { it.triggerAt }

  private fun readLocked(c: Context): MutableList<AlarmRecord> {
    val raw = Prefs.get(c).getString(KEY_ALARMS, null) ?: return mutableListOf()
    return try {
      val arr = JSONArray(raw)
      MutableList(arr.length()) { AlarmRecord.fromJson(arr.getJSONObject(it)) }
    } catch (e: Exception) {
      mutableListOf()
    }
  }

  private fun ensureMigratedLocked(c: Context) {
    val prefs = Prefs.get(c)
    if (prefs.getBoolean(KEY_MIGRATED, false)) return
    val alarms = readLocked(c)
    if (alarms.isEmpty()) {
      val next = Prefs.nextAlarm(c)
      val session = Prefs.session(c)
      val watchUntil = Prefs.guardWatchUntil(c)
      val now = System.currentTimeMillis()
      val cal = java.util.Calendar.getInstance()
      when {
        session.isNotEmpty() && !Prefs.stopped(c) -> {
          cal.timeInMillis = if (Prefs.ringStart(c) > 0) Prefs.ringStart(c) else now
          alarms.add(
            AlarmRecord(
              id = newId(),
              hour = cal.get(java.util.Calendar.HOUR_OF_DAY),
              minute = cal.get(java.util.Calendar.MINUTE),
              triggerAt = if (next > 0) next else now,
              fadeSec = Prefs.fadeSec(c),
              guardEnabled = Prefs.guardEnabled(c),
              guardWindowMin = Prefs.guardWindowMin(c),
              guardInactivityMin = Prefs.guardInactivityMin(c),
              state = AlarmRecord.STATE_RINGING,
              sessionId = session,
              ringStart = Prefs.ringStart(c),
              source = "migrated",
            )
          )
        }
        watchUntil > now -> {
          alarms.add(
            AlarmRecord(
              id = newId(),
              hour = cal.get(java.util.Calendar.HOUR_OF_DAY),
              minute = cal.get(java.util.Calendar.MINUTE),
              triggerAt = now,
              fadeSec = Prefs.fadeSec(c),
              guardEnabled = true,
              guardWindowMin = Prefs.guardWindowMin(c),
              guardInactivityMin = Prefs.guardInactivityMin(c),
              state = AlarmRecord.STATE_GUARDING,
              guardWatchUntil = watchUntil,
              guardLastActivity = Prefs.guardLastActivity(c),
              source = "migrated",
            )
          )
          if (next > now) alarms.add(legacyWaiting(c, next))
        }
        next > now -> alarms.add(legacyWaiting(c, next))
      }
      if (alarms.isNotEmpty()) {
        val arr = JSONArray()
        alarms.forEach { arr.put(it.toJson()) }
        Prefs.put(c, KEY_ALARMS, arr.toString())
      }
    }
    Prefs.put(c, KEY_MIGRATED, true)
  }

  private fun legacyWaiting(c: Context, triggerAt: Long): AlarmRecord {
    val cal = java.util.Calendar.getInstance().apply { timeInMillis = triggerAt }
    return AlarmRecord(
      id = newId(),
      hour = cal.get(java.util.Calendar.HOUR_OF_DAY),
      minute = cal.get(java.util.Calendar.MINUTE),
      triggerAt = triggerAt,
      fadeSec = Prefs.fadeSec(c),
      guardEnabled = Prefs.guardEnabled(c),
      guardWindowMin = Prefs.guardWindowMin(c),
      guardInactivityMin = Prefs.guardInactivityMin(c),
      state = AlarmRecord.STATE_WAITING,
      source = "migrated",
    )
  }

  /** Keep the old flat keys as a mirror (downgrade safety / old UI). */
  private fun mirrorLegacyLocked(c: Context, alarms: List<AlarmRecord>) {
    val ringing = alarms.firstOrNull { it.state == AlarmRecord.STATE_RINGING }
    val guarding = alarms.firstOrNull { it.state == AlarmRecord.STATE_GUARDING }
    val next = alarms.filter { it.enabled && it.state == AlarmRecord.STATE_WAITING }
      .minByOrNull { it.triggerAt }
    Prefs.put(c, Prefs.KEY_NEXT_ALARM, next?.triggerAt ?: 0L)
    Prefs.put(c, Prefs.KEY_SESSION, ringing?.sessionId ?: "")
    Prefs.put(c, Prefs.KEY_STOPPED, ringing == null)
    Prefs.put(c, Prefs.KEY_RING_START, ringing?.ringStart ?: 0L)
    Prefs.put(c, Prefs.KEY_GUARD_WATCH_UNTIL, guarding?.guardWatchUntil ?: 0L)
    Prefs.put(c, Prefs.KEY_GUARD_LAST_ACTIVITY, guarding?.guardLastActivity ?: 0L)
  }
}
