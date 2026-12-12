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

  fun get(c: Context): SharedPreferences = c.getSharedPreferences(NAME, Context.MODE_PRIVATE)

  fun fadeSec(c: Context): Int = get(c).getInt(KEY_FADE_SEC, 60)
  fun vibAmp(c: Context): Int = get(c).getInt(KEY_VIB_AMP, 200)
  fun vibPattern(c: Context): Int = get(c).getInt(KEY_VIB_PATTERN, 0)
  fun earphoneOnly(c: Context): Boolean = get(c).getBoolean(KEY_EARPHONE_ONLY, true)
  fun noEarphone(c: Context): Int = get(c).getInt(KEY_NO_EARPHONE, 0)
  fun nextAlarm(c: Context): Long = get(c).getLong(KEY_NEXT_ALARM, 0L)
  fun session(c: Context): String = get(c).getString(KEY_SESSION, "") ?: ""
  fun stopped(c: Context): Boolean = get(c).getBoolean(KEY_STOPPED, true)
  fun ringStart(c: Context): Long = get(c).getLong(KEY_RING_START, 0L)

  fun put(c: Context, key: String, v: Int) = get(c).edit().putInt(key, v).apply()
  fun put(c: Context, key: String, v: Boolean) = get(c).edit().putBoolean(key, v).apply()
  fun put(c: Context, key: String, v: Long) = get(c).edit().putLong(key, v).apply()
  fun put(c: Context, key: String, v: String) = get(c).edit().putString(key, v).apply()
}
