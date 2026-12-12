package jp.dino3616.myualarm

import android.content.Context
import android.content.SharedPreferences

object Prefs {
  private const val NAME = "myu_alarm"

  const val KEY_FADE_SEC = "fade_sec"
  const val KEY_VIB_AMP = "vib_amp"
  const val KEY_VIB_PATTERN = "vib_pattern"
  const val KEY_EARPHONE_ONLY = "earphone_only"
  const val KEY_NO_EARPHONE = "no_earphone"
  const val KEY_NEXT_ALARM = "next_alarm"
  const val KEY_SESSION = "session"
  const val KEY_STOPPED = "stopped"
  const val KEY_RING_START = "ring_start"
  const val KEY_GUARD_ENABLED = "guard_enabled"
  const val KEY_GUARD_WINDOW_MIN = "guard_window_min"
  const val KEY_GUARD_INACTIVITY_MIN = "guard_inactivity_min"
  const val KEY_GUARD_CONFIRM_MODE = "guard_confirm_mode"
  const val KEY_GUARD_WATCH_UNTIL = "guard_watch_until"
  const val KEY_GUARD_LAST_ACTIVITY = "guard_last_activity"
  const val KEY_SERVER_URL = "server_url"
  const val KEY_DEVICE_TOKEN = "device_token"
  const val KEY_RESIDENT_ENABLED = "resident_enabled"
  const val KEY_LAST_POLL_AT = "last_poll_at"
  const val KEY_LAST_POLL_STATUS = "last_poll_status"
  const val KEY_LAST_SET_NONCE = "last_set_nonce"

  fun get(c: Context): SharedPreferences = c.getSharedPreferences(NAME, Context.MODE_PRIVATE)

  fun fadeSec(c: Context): Int = get(c).getInt(KEY_FADE_SEC, 30)
  fun vibAmp(c: Context): Int = get(c).getInt(KEY_VIB_AMP, 200)
  fun vibPattern(c: Context): Int = get(c).getInt(KEY_VIB_PATTERN, 0)
  fun earphoneOnly(c: Context): Boolean = get(c).getBoolean(KEY_EARPHONE_ONLY, true)
  fun noEarphone(c: Context): Int = get(c).getInt(KEY_NO_EARPHONE, 0)
  fun nextAlarm(c: Context): Long = get(c).getLong(KEY_NEXT_ALARM, 0L)
  fun session(c: Context): String = get(c).getString(KEY_SESSION, "") ?: ""
  fun stopped(c: Context): Boolean = get(c).getBoolean(KEY_STOPPED, true)
  fun ringStart(c: Context): Long = get(c).getLong(KEY_RING_START, 0L)
  fun guardEnabled(c: Context): Boolean = get(c).getBoolean(KEY_GUARD_ENABLED, true)
  fun guardWindowMin(c: Context): Int = get(c).getInt(KEY_GUARD_WINDOW_MIN, 60)
  fun guardInactivityMin(c: Context): Int = get(c).getInt(KEY_GUARD_INACTIVITY_MIN, 15)
  fun guardConfirmMode(c: Context): Int = get(c).getInt(KEY_GUARD_CONFIRM_MODE, 0)
  fun guardWatchUntil(c: Context): Long = get(c).getLong(KEY_GUARD_WATCH_UNTIL, 0L)
  fun guardLastActivity(c: Context): Long = get(c).getLong(KEY_GUARD_LAST_ACTIVITY, 0L)
  fun serverUrl(c: Context): String = get(c).getString(KEY_SERVER_URL, "") ?: ""
  fun deviceToken(c: Context): String = get(c).getString(KEY_DEVICE_TOKEN, "") ?: ""
  fun residentEnabled(c: Context): Boolean = get(c).getBoolean(KEY_RESIDENT_ENABLED, true)
  fun lastPollAt(c: Context): Long = get(c).getLong(KEY_LAST_POLL_AT, 0L)
  fun lastPollStatus(c: Context): String = get(c).getString(KEY_LAST_POLL_STATUS, "") ?: ""
  fun lastSetNonce(c: Context): String = get(c).getString(KEY_LAST_SET_NONCE, "") ?: ""

  fun put(c: Context, key: String, v: Int) = get(c).edit().putInt(key, v).apply()
  fun put(c: Context, key: String, v: Boolean) = get(c).edit().putBoolean(key, v).apply()
  fun put(c: Context, key: String, v: Long) = get(c).edit().putLong(key, v).apply()
  fun put(c: Context, key: String, v: String) = get(c).edit().putString(key, v).apply()
}
