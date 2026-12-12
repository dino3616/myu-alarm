package jp.dino3616.myualarm

import jp.dino3616.myualarm.core.BuildConfig
import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Stop code derivation (must match README.md exactly):
 *   key     = UTF-8 bytes of the secret string (BuildConfig.STOP_SECRET,
 *             injected at build time from MYU_ALARM_STOP_SECRET)
 *   message = UTF-8 bytes of the session id (e.g. "K7QX2M")
 *   mac     = HMAC-SHA256(key, message)
 *   n       = first 4 bytes of mac as unsigned big-endian integer
 *   code    = n mod 1,000,000, formatted as zero-padded 6 digits
 */
object StopCode {
  private val ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray()

  fun newSessionId(): String {
    val r = SecureRandom()
    return buildString(6) {
      repeat(6) { append(ALPHABET[r.nextInt(ALPHABET.size)]) }
    }
  }

  fun codeFor(sessionId: String): String {
    val secret = BuildConfig.STOP_SECRET
    if (secret.isEmpty()) return "------"
    return try {
      val mac = Mac.getInstance("HmacSHA256")
      mac.init(SecretKeySpec(secret.toByteArray(StandardCharsets.UTF_8), "HmacSHA256"))
      val out = mac.doFinal(sessionId.toByteArray(StandardCharsets.UTF_8))
      val n = ((out[0].toLong() and 0xff) shl 24) or
        ((out[1].toLong() and 0xff) shl 16) or
        ((out[2].toLong() and 0xff) shl 8) or
        (out[3].toLong() and 0xff)
      String.format("%06d", n % 1_000_000L)
    } catch (e: Exception) {
      "------"
    }
  }

  /** HMAC-SHA256 hex signature of an arbitrary payload (set commands). */
  fun signPayload(payload: String): String {
    val secret = BuildConfig.STOP_SECRET
    if (secret.isEmpty()) return ""
    return try {
      val mac = Mac.getInstance("HmacSHA256")
      mac.init(SecretKeySpec(secret.toByteArray(StandardCharsets.UTF_8), "HmacSHA256"))
      mac.doFinal(payload.toByteArray(StandardCharsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
    } catch (e: Exception) {
      ""
    }
  }

  fun verifyPayload(payload: String, sig: String?): Boolean {
    if (sig.isNullOrEmpty()) return false
    val expected = signPayload(payload)
    if (expected.isEmpty() || expected.length != sig.length) return false
    var diff = 0
    for (i in expected.indices) diff = diff or (expected[i].code xor sig[i].code)
    return diff == 0
  }

  fun verify(sessionId: String?, input: String?): Boolean {
    if (sessionId.isNullOrEmpty() || input == null) return false
    return codeFor(sessionId) == input.trim()
  }
}
