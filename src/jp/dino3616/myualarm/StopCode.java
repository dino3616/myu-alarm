package jp.dino3616.myualarm;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Stop code derivation (must match README.md exactly):
 *   key     = UTF-8 bytes of the secret hex string (Secret.VALUE)
 *   message = UTF-8 bytes of the session id (e.g. "K7QX2M")
 *   mac     = HMAC-SHA256(key, message)
 *   n       = first 4 bytes of mac as unsigned big-endian integer
 *   code    = n mod 1,000,000, formatted as zero-padded 6 digits
 */
public final class StopCode {
    private static final char[] ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray();

    private StopCode() {}

    public static String newSessionId() {
        SecureRandom r = new SecureRandom();
        StringBuilder sb = new StringBuilder(6);
        for (int i = 0; i < 6; i++) sb.append(ALPHABET[r.nextInt(ALPHABET.length)]);
        return sb.toString();
    }

    public static String codeFor(String sessionId) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(Secret.VALUE.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] out = mac.doFinal(sessionId.getBytes(StandardCharsets.UTF_8));
            long n = ((out[0] & 0xffL) << 24) | ((out[1] & 0xffL) << 16)
                   | ((out[2] & 0xffL) << 8) | (out[3] & 0xffL);
            return String.format("%06d", n % 1000000L);
        } catch (Exception e) {
            return "------";
        }
    }

    public static boolean verify(String sessionId, String input) {
        if (sessionId == null || sessionId.isEmpty() || input == null) return false;
        return codeFor(sessionId).equals(input.trim());
    }
}
