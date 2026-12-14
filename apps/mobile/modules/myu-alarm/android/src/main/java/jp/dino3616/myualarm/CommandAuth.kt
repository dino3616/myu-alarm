package jp.dino3616.myualarm

import android.util.Base64
import java.nio.charset.StandardCharsets
import java.security.KeyFactory
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

/**
 * Command authentication (protocol v2, docs/adr-0002-command-signing.md).
 *
 * Commands from みゅ (set / delete / disable / stop) are signed with
 * ECDSA P-256. The private key lives only on みゅ's machine; this app
 * embeds only the public key, so extracting the APK yields nothing
 * that can sign. (The old design embedded an HMAC secret in
 * BuildConfig — APK extraction was secret extraction.)
 *
 * Canonical payloads (must match packages/shared):
 *   set:<hour>:<minute>:<fade>:<guard>:<window>:<inactive>:<nonce>:<ts>
 *   delete|disable:<hour>:<minute>:<nonce>:<ts>
 *   stop:<session>:<nonce>:<ts>
 *   confirm-awake:<nonce>:<ts>
 * Signature: DER ECDSA over SHA-256, base64url.
 */
object CommandAuth {
  // SPKI DER, base64. Public key: safe to commit/ship.
  private const val PUBLIC_KEY_SPKI_BASE64 =
    "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEBKXAsp5emj4uz2ZB+0LUu456dCtWxOG2ckyApOiHT8q+ta6JCXTpsaPWKnP7TBXUDM/YJAPBhIcnbvnbcfGVqQ=="

  private val ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray()

  fun newSessionId(): String {
    val r = SecureRandom()
    return buildString(6) {
      repeat(6) { append(ALPHABET[r.nextInt(ALPHABET.size)]) }
    }
  }

  fun verifyPayload(payload: String, sigBase64Url: String?): Boolean {
    if (sigBase64Url.isNullOrEmpty()) return false
    return try {
      val keyBytes = Base64.decode(PUBLIC_KEY_SPKI_BASE64, Base64.DEFAULT)
      val publicKey = KeyFactory.getInstance("EC")
        .generatePublic(X509EncodedKeySpec(keyBytes))
      val sigBytes = Base64.decode(sigBase64Url, Base64.URL_SAFE or Base64.NO_WRAP)
      val verifier = Signature.getInstance("SHA256withECDSA")
      verifier.initVerify(publicKey)
      verifier.update(payload.toByteArray(StandardCharsets.UTF_8))
      verifier.verify(sigBytes)
    } catch (e: Exception) {
      false
    }
  }

  fun verifyStop(sessionId: String?, nonce: String?, ts: Long, sig: String?): Boolean {
    if (sessionId.isNullOrEmpty() || nonce.isNullOrEmpty() || ts <= 0) return false
    if (kotlin.math.abs(System.currentTimeMillis() - ts) >= 10 * 60_000L) return false
    return verifyPayload("stop:$sessionId:$nonce:$ts", sig)
  }
}
