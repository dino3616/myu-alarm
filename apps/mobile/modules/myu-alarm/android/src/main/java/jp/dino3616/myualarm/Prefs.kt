package jp.dino3616.myualarm

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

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
  const val KEY_SEEN_NONCES = "seen_nonces"
  private const val KEY_DEVICE_TOKEN_ENC = "device_token_enc"
  private const val KEYSTORE_ALIAS = "myu_alarm_device_token"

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
  /**
   * Device token, encrypted at rest with an Android Keystore AES-GCM
   * key (the key never leaves the Keystore). A plaintext value from
   * older versions is migrated on first read and then erased.
   */
  fun deviceToken(c: Context): String {
    val enc = get(c).getString(KEY_DEVICE_TOKEN_ENC, "") ?: ""
    if (enc.isNotEmpty()) return decryptToken(enc)
    val legacy = get(c).getString(KEY_DEVICE_TOKEN, "") ?: ""
    if (legacy.isNotEmpty()) {
      putDeviceToken(c, legacy)
      get(c).edit().remove(KEY_DEVICE_TOKEN).apply()
    }
    return legacy
  }

  fun putDeviceToken(c: Context, token: String) {
    get(c).edit()
      .putString(KEY_DEVICE_TOKEN_ENC, encryptToken(token))
      .remove(KEY_DEVICE_TOKEN)
      .apply()
  }

  private fun tokenKey(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (ks.getEntry(KEYSTORE_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    gen.init(
      KeyGenParameterSpec.Builder(
        KEYSTORE_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .build()
    )
    return gen.generateKey()
  }

  private fun encryptToken(token: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, tokenKey())
    val ct = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" +
      Base64.encodeToString(ct, Base64.NO_WRAP)
  }

  private fun decryptToken(enc: String): String = try {
    val (ivB64, ctB64) = enc.split(":", limit = 2)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(
      Cipher.DECRYPT_MODE, tokenKey(),
      GCMParameterSpec(128, Base64.decode(ivB64, Base64.NO_WRAP)),
    )
    String(cipher.doFinal(Base64.decode(ctB64, Base64.NO_WRAP)), Charsets.UTF_8)
  } catch (e: Exception) {
    ""
  }

  /** Recently applied command nonces (replay guard beyond the last one). */
  fun seenNonces(c: Context): List<String> =
    (get(c).getString(KEY_SEEN_NONCES, "") ?: "").split(",").filter { it.isNotEmpty() }

  fun rememberNonce(c: Context, nonce: String) {
    val next = (seenNonces(c) + nonce).distinct().takeLast(32)
    put(c, KEY_SEEN_NONCES, next.joinToString(","))
  }
  fun residentEnabled(c: Context): Boolean = get(c).getBoolean(KEY_RESIDENT_ENABLED, true)
  fun lastPollAt(c: Context): Long = get(c).getLong(KEY_LAST_POLL_AT, 0L)
  fun lastPollStatus(c: Context): String = get(c).getString(KEY_LAST_POLL_STATUS, "") ?: ""
  fun lastSetNonce(c: Context): String = get(c).getString(KEY_LAST_SET_NONCE, "") ?: ""

  fun put(c: Context, key: String, v: Int) = get(c).edit().putInt(key, v).apply()
  fun put(c: Context, key: String, v: Boolean) = get(c).edit().putBoolean(key, v).apply()
  fun put(c: Context, key: String, v: Long) = get(c).edit().putLong(key, v).apply()
  fun put(c: Context, key: String, v: String) = get(c).edit().putString(key, v).apply()
}
