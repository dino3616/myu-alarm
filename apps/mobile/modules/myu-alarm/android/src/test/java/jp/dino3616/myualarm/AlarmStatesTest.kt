package jp.dino3616.myualarm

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
}
