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
}
