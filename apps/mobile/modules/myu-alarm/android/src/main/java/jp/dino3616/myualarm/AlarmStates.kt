package jp.dino3616.myualarm

/**
 * Pure state predicates, kept Android-free so they can be unit tested
 * on the JVM.
 */
object AlarmStates {
  /**
   * States a remote delete-by-time command may remove.
   *
   * Guarding must be included: after wake proof the alarm leaves
   * WAITING, so a WAITING-only filter made the 二度寝 guard
   * unstoppable remotely (deleteAlarm itself already stops
   * GuardService for a guarding record). Ringing is excluded on
   * purpose: stopping a ringing alarm requires wake proof (or the
   * emergency stop), not a delete command.
   */
  fun isDeletableByTime(state: String): Boolean =
    state == AlarmRecord.STATE_WAITING || state == AlarmRecord.STATE_GUARDING

  /**
   * States a confirm-awake （起床確定） ends: the guard watch itself,
   * and a ringing record that came from the guard re-ring. A normal
   * ringing alarm is never a target — stopping it requires wake
   * proof, and confirm-awake must not become a proof bypass.
   * Waiting/queued alarms are untouched (they are future wake-ups,
   * not guard state).
   */
  fun isConfirmAwakeTarget(state: String, guardOrigin: Boolean): Boolean =
    state == AlarmRecord.STATE_GUARDING ||
      (state == AlarmRecord.STATE_RINGING && guardOrigin)

  /**
   * Guard window end after a proof stop.
   *
   * First proof (scheduled ring): window starts now. Proof after a
   * guard re-ring: keep the original window end — resetting it to
   * now+window on every proof extended monitoring indefinitely
   * (2026-12-14: re-rings at 05:30/05:46 pushed the end past the
   * 06:00 alarm, which then rang as a guard re-ring). A return
   * value <= now means the window already elapsed during the
   * re-ring; the caller finishes the record instead of guarding.
   */
  fun guardWatchUntilAfterProof(
    now: Long,
    guardWindowMin: Int,
    guardOrigin: Boolean,
    existingWatchUntil: Long,
  ): Long =
    if (guardOrigin && existingWatchUntil > 0L) existingWatchUntil
    else now + guardWindowMin * 60_000L
}
