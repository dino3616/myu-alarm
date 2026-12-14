package jp.dino3616.myualarm

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar

/**
 * HTTPS long-polling client for みゅ's remote commands. No Firebase.
 *
 * Transport: the app polls みゅ's server (apps/server in this repo).
 * Commands are ECDSA-signed (private key on みゅ's machine only; the
 * app verifies with the embedded public key), so the URL leaking does
 * not let a third party set or stop alarms. Network failure always fails safe: the alarm keeps
 * ringing, and a set command is simply retried on the next poll.
 */
object RemoteClient {
  /** Outcome of one set-command long-poll, for the resident loop. */
  enum class PollOutcome { APPLIED, NO_COMMAND, ERROR }

  private fun base(c: Context): String = Prefs.serverUrl(c).trimEnd('/')
  private fun token(c: Context): String = Prefs.deviceToken(c)

  fun isConfigured(c: Context): Boolean = base(c).startsWith("https://") && token(c).isNotEmpty()

  private fun request(c: Context, method: String, path: String, body: String?): Pair<Int, String> {
    val conn = URL(base(c) + path).openConnection() as HttpURLConnection
    conn.requestMethod = method
    conn.connectTimeout = 10_000
    conn.readTimeout = 35_000
    conn.setRequestProperty("Authorization", "Bearer ${token(c)}")
    // Explicit UA: Cloudflare (workers.dev) blocks some default library UAs (error 1010).
    conn.setRequestProperty("User-Agent", "myu-alarm/1.0 (Android)")
    if (body != null) {
      conn.doOutput = true
      conn.setRequestProperty("Content-Type", "application/json")
      conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
    }
    val code = conn.responseCode
    val text = try {
      (if (code in 200..299) conn.inputStream else conn.errorStream)
        ?.bufferedReader()?.readText() ?: ""
    } catch (e: Exception) {
      ""
    }
    conn.disconnect()
    return code to text
  }

  private fun notePoll(c: Context, status: String) {
    Prefs.put(c, Prefs.KEY_LAST_POLL_AT, System.currentTimeMillis())
    Prefs.put(c, Prefs.KEY_LAST_POLL_STATUS, status)
  }

  /**
   * Ack body reporting what a command actually did: how many records
   * it changed (0 is a real answer, e.g. delete-by-time during a
   * guard re-ring) and the remaining non-done records. Without this
   * the caller cannot tell "applied" from "matched nothing" and
   * claims success it did not verify (2026-12-14).
   */
  private fun ackBody(c: Context, nonce: String, applied: Int): String {
    val remaining = JSONArray()
    AlarmStore.all(c)
      .filter { it.state != AlarmRecord.STATE_DONE }
      .take(25)
      .forEach {
        remaining.put(
          JSONObject()
            .put("hour", it.hour)
            .put("minute", it.minute)
            .put("state", it.state)
            .put("enabled", it.enabled)
            .put("guardOrigin", it.guardOrigin)
        )
      }
    return JSONObject()
      .put("nonce", nonce)
      .put("applied", applied)
      .put("remaining", remaining)
      .toString()
  }

  /**
   * One long-poll for a stop command for [session]. Returns true when a
   * valid signed stop was received and applied (proof stop + ack).
   */
  fun pollStopOnce(c: Context, session: String): Boolean {
    if (!isConfigured(c) || session.isEmpty()) return false
    return try {
      val (code, text) = request(c, "GET", "/sessions/$session/command?wait=25", null)
      when (code) {
        200 -> {
          val json = JSONObject(text)
          val cmdSession = json.optString("session")
          val nonce = json.optString("nonce")
          val ts = json.optLong("ts")
          val sig = json.optString("sig")
          if (cmdSession == session && CommandAuth.verifyStop(session, nonce, ts, sig)) {
            notePoll(c, "stop received")
            val applied = if (AlarmScheduler.proofStop(c)) 1 else 0
            runCatching {
              request(c, "POST", "/sessions/$session/ack", ackBody(c, nonce, applied))
            }
            true
          } else {
            notePoll(c, "invalid stop command ignored")
            false
          }
        }
        204 -> {
          notePoll(c, "polling (no command)")
          false
        }
        else -> {
          notePoll(c, "server error $code")
          false
        }
      }
    } catch (e: Exception) {
      notePoll(c, "offline: ${e.javaClass.simpleName}")
      false
    }
  }

  /**
   * One long-poll for a remote alarm command. Types:
   *  - "set" (default): ADD an alarm (never overwrites others;
   *    same time already waiting updates that alarm).
   *  - "delete": remove waiting/guarding alarms at hour:minute
   *    (never a ringing one).
   *  - "disable": disable waiting alarms at hour:minute.
   *  - "confirm-awake": end the 二度寝 guard (guarding records and a
   *    guard-originated ringing record) without another proof.
   * Applies only when the ECDSA signature verifies, the timestamp is
   * fresh, and the nonce was not seen before (last 32 remembered). The resident service long-polls
   * continuously: APPLIED and NO_COMMAND (the server held the request
   * for the full wait) both re-poll immediately, so a command is
   * applied within about a second of みゅ sending it. ERROR backs off.
   * The ack reports the applied record count + remaining records.
   */
  fun pollSetOnce(c: Context): PollOutcome {
    if (!isConfigured(c)) return PollOutcome.ERROR
    return try {
      val since = Prefs.lastSetNonce(c)
      val (code, text) = request(c, "GET", "/commands/set?wait=25&since=$since", null)
      when (code) {
        200 -> {
          val j = JSONObject(text)
          val type = j.optString("type", "set")
          // confirm-awake has no time target; -1 marks "absent" and
          // fails the range check for the time-targeted types.
          val hour = j.optInt("hour", -1)
          val minute = j.optInt("minute", -1)
          val nonce = j.getString("nonce")
          val ts = j.getLong("ts")
          val sig = j.getString("sig")
          val fresh = kotlin.math.abs(System.currentTimeMillis() - ts) < 10 * 60_000L
          val unseen = nonce !in Prefs.seenNonces(c)
          val timeOk = hour in 0..23 && minute in 0..59
          val timeLabel = "$hour:${minute.toString().padStart(2, '0')}"
          var valid = false
          var appliedCount = 0
          when (type) {
            "confirm-awake" -> {
              val payload = "confirm-awake:$nonce:$ts"
              if (fresh && unseen && CommandAuth.verifyPayload(payload, sig)) {
                appliedCount = AlarmScheduler.confirmAwake(c)
                valid = true
                notePoll(c, "confirm-awake by みゅ ($appliedCount)")
              }
            }
            "delete", "disable" -> {
              val payload = "$type:$hour:$minute:$nonce:$ts"
              if (timeOk && fresh && unseen && CommandAuth.verifyPayload(payload, sig)) {
                appliedCount = if (type == "delete") {
                  AlarmScheduler.deleteByTime(c, hour, minute)
                } else {
                  AlarmScheduler.disableByTime(c, hour, minute)
                }
                valid = true
                notePoll(c, "alarm $type by みゅ $timeLabel ($appliedCount)")
              }
            }
            "set" -> {
              val fade = j.optInt("fade", Prefs.fadeSec(c))
              val guard = j.optInt("guard", if (Prefs.guardEnabled(c)) 1 else 0)
              val window = j.optInt("window", Prefs.guardWindowMin(c))
              val inactive = j.optInt("inactive", Prefs.guardInactivityMin(c))
              val payload = "set:$hour:$minute:$fade:$guard:$window:$inactive:$nonce:$ts"
              if (timeOk && fresh && unseen && CommandAuth.verifyPayload(payload, sig)) {
                // Per-alarm snapshot: do not mutate global defaults,
                // so this set cannot change other alarms.
                AlarmScheduler.addAlarm(
                  c, hour, minute,
                  fade.coerceIn(0, 3600), guard == 1,
                  window.coerceIn(1, 480), inactive.coerceIn(1, 240),
                  source = "remote",
                )
                appliedCount = 1
                valid = true
                notePoll(c, "alarm added by みゅ $timeLabel")
              }
            }
            else -> Unit // unknown type: acked as applied 0 and dropped
          }
          // Even an invalid/stale command is acked and dropped: with
          // continuous long-polling it would otherwise be returned
          // again immediately and block the queue (busy loop). The
          // ack still reports applied 0 + remaining, so the caller
          // sees that nothing changed.
          Prefs.put(c, Prefs.KEY_LAST_SET_NONCE, nonce)
          Prefs.rememberNonce(c, nonce)
          runCatching {
            request(c, "POST", "/commands/set/ack", ackBody(c, nonce, appliedCount))
          }
          if (!valid) notePoll(c, "invalid command dropped")
          PollOutcome.APPLIED
        }
        204 -> {
          notePoll(c, "polling (no command)")
          PollOutcome.NO_COMMAND
        }
        else -> {
          notePoll(c, "server error $code")
          PollOutcome.ERROR
        }
      }
    } catch (e: Exception) {
      notePoll(c, "offline: ${e.javaClass.simpleName}")
      PollOutcome.ERROR
    }
  }

  fun nextTrigger(hour: Int, minute: Int): Long {
    val cal = Calendar.getInstance().apply {
      set(Calendar.HOUR_OF_DAY, hour.coerceIn(0, 23))
      set(Calendar.MINUTE, minute.coerceIn(0, 59))
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
    }
    if (cal.timeInMillis <= System.currentTimeMillis()) {
      cal.add(Calendar.DAY_OF_YEAR, 1)
    }
    return cal.timeInMillis
  }
}
