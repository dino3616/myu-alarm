package jp.dino3616.myualarm

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlarmStatesTest {
  @Test
  fun waitingIsDeletableByTime() {
    assertTrue(AlarmStates.isDeletableByTime(AlarmRecord.STATE_WAITING))
  }

  @Test
  fun guardingIsDeletableByTime() {
    // Regression: remote delete used to miss the 二度寝 guard because
    // the record is no longer WAITING after wake proof.
    assertTrue(AlarmStates.isDeletableByTime(AlarmRecord.STATE_GUARDING))
  }

  @Test
  fun ringingIsNotDeletableByTime() {
    assertFalse(AlarmStates.isDeletableByTime(AlarmRecord.STATE_RINGING))
  }

  @Test
  fun queuedAndDoneAreNotDeletableByTime() {
    assertFalse(AlarmStates.isDeletableByTime(AlarmRecord.STATE_QUEUED))
    assertFalse(AlarmStates.isDeletableByTime(AlarmRecord.STATE_DONE))
  }

  @Test
  fun confirmAwakeEndsGuardingAndGuardRinging() {
    assertTrue(AlarmStates.isConfirmAwakeTarget(AlarmRecord.STATE_GUARDING, false))
    assertTrue(AlarmStates.isConfirmAwakeTarget(AlarmRecord.STATE_RINGING, true))
  }

  @Test
  fun confirmAwakeNeverStopsNormalRingingOrFutureAlarms() {
    // Regression guard: confirm-awake must not become a proof bypass
    // for a scheduled ring, nor cancel future wake-ups.
    assertFalse(AlarmStates.isConfirmAwakeTarget(AlarmRecord.STATE_RINGING, false))
    assertFalse(AlarmStates.isConfirmAwakeTarget(AlarmRecord.STATE_WAITING, false))
    assertFalse(AlarmStates.isConfirmAwakeTarget(AlarmRecord.STATE_WAITING, true))
    assertFalse(AlarmStates.isConfirmAwakeTarget(AlarmRecord.STATE_QUEUED, true))
    assertFalse(AlarmStates.isConfirmAwakeTarget(AlarmRecord.STATE_DONE, true))
  }

  @Test
  fun firstProofStartsGuardWindowNow() {
    val now = 1_000_000L
    assertEquals(
      now + 60 * 60_000L,
      AlarmStates.guardWatchUntilAfterProof(now, 60, false, 0L),
    )
  }

  @Test
  fun proofAfterGuardReRingKeepsOriginalWindowEnd() {
    // Regression 2026-12-14: each proof reset the window to
    // now+60min, so monitoring kept extending past the next alarm.
    val originalEnd = 5_000_000L
    val proofAt = 4_000_000L
    assertEquals(
      originalEnd,
      AlarmStates.guardWatchUntilAfterProof(proofAt, 60, true, originalEnd),
    )
  }

  @Test
  fun proofAfterWindowElapsedReturnsPastEnd() {
    // Caller finishes the record instead of guarding again.
    val originalEnd = 5_000_000L
    val proofAt = 6_000_000L
    assertEquals(
      originalEnd,
      AlarmStates.guardWatchUntilAfterProof(proofAt, 60, true, originalEnd),
    )
  }
}
