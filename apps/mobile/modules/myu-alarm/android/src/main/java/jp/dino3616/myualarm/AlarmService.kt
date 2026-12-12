package jp.dino3616.myualarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

class AlarmService : Service() {
  private var player: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private val handler = Handler(Looper.getMainLooper())
  private var fadeStartMs = 0L
  private var ringing = false
  @Volatile private var pollThread: Thread? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopRinging()
      stopSelf()
      return START_NOT_STICKY
    }
    startForegroundWithNotification()
    if (!ringing) {
      ringing = true
      acquireWakeLock()
      startVibration()
      startSound()
      openRingScreen()
      startStopPolling()
    }
    // If the system kills us while not proof-stopped, come back.
    return START_STICKY
  }

  private fun startForegroundWithNotification() {
    val nm = getSystemService(NOTIFICATION_SERVICE) as? NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      val ch = NotificationChannel(CHANNEL, "アラーム鳴動", NotificationManager.IMPORTANCE_HIGH)
      ch.setSound(null, null)
      ch.enableVibration(false)
      nm?.createNotificationChannel(ch)
    }
    val full = Intent(this, RingActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    val fullPi = PendingIntent.getActivity(
      this, 1, full,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(this, CHANNEL)
    } else {
      @Suppress("DEPRECATION") Notification.Builder(this)
    }
    val n = builder
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("みゅアラーム")
      .setContentText("起きて、自撮りとセッションIDをみゅに送って")
      .setCategory(Notification.CATEGORY_ALARM)
      .setOngoing(true)
      .setFullScreenIntent(fullPi, true)
      .setContentIntent(fullPi)
      .build()
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    } else {
      startForeground(NOTIF_ID, n)
    }
  }

  private fun openRingScreen() {
    val i = Intent(this, RingActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    try {
      startActivity(i)
    } catch (ignored: Exception) {
      // Background activity start may be blocked; the full-screen
      // notification intent is the primary path.
    }
  }

  private fun acquireWakeLock() {
    val pm = getSystemService(POWER_SERVICE) as? PowerManager ?: return
    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "myualarm:ring").apply {
      setReferenceCounted(false)
      acquire(60 * 60 * 1000L) // 1h max; backups re-acquire
    }
  }

  private fun findHeadset(): AudioDeviceInfo? {
    val am = getSystemService(AUDIO_SERVICE) as? AudioManager ?: return null
    val types = setOf(
      AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      AudioDeviceInfo.TYPE_BLE_HEADSET,
      AudioDeviceInfo.TYPE_USB_HEADSET,
      AudioDeviceInfo.TYPE_HEARING_AID,
    )
    return am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull { it.type in types }
  }

  private fun startSound() {
    val headset = findHeadset()
    val earphoneOnly = Prefs.earphoneOnly(this)
    if (earphoneOnly && headset == null && Prefs.noEarphone(this) == 1) {
      return // vibrate only when no earphones
    }
    val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
      ?: return
    try {
      player = MediaPlayer().apply {
        setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
        if (earphoneOnly && headset != null) {
          setPreferredDevice(headset)
        }
        setDataSource(this@AlarmService, uri)
        isLooping = true
        setVolume(0.01f, 0.01f)
        prepare()
        start()
      }
      fadeStartMs = System.currentTimeMillis()
      handler.post(fadeStep)
    } catch (e: Exception) {
      player?.release()
      player = null
    }
  }

  private val fadeStep = object : Runnable {
    override fun run() {
      val p = player ?: return
      if (!ringing) return
      val totalMs = max(1, AlarmStore.ringing(this@AlarmService)?.fadeSec ?: Prefs.fadeSec(this@AlarmService)) * 1000L
      val progress = min(1f, (System.currentTimeMillis() - fadeStartMs) / totalMs.toFloat())
      val v = max(0.01f, progress.toDouble().pow(1.5).toFloat()) // gentle start, firm finish
      try {
        p.setVolume(v, v)
      } catch (ignored: Exception) {
      }
      if (progress < 1f) handler.postDelayed(this, 250)
    }
  }

  private fun startVibration() {
    vibrator = getSystemService(VIBRATOR_SERVICE) as? Vibrator
    val vib = vibrator ?: return
    if (!vib.hasVibrator()) return
    val amp = max(1, min(255, Prefs.vibAmp(this)))
    val (timings, amps) = when (Prefs.vibPattern(this)) {
      1 -> longArrayOf(0, 300, 200, 300, 200, 300, 700) to
        intArrayOf(0, amp, 0, amp, 0, amp, 0) // short pulses
      2 -> longArrayOf(0, 800, 200, 800, 200, 800, 600) to
        intArrayOf(0, amp, 0, max(1, amp / 3), 0, amp, 0) // wave: strong / weak
      else -> longArrayOf(0, 1000, 500) to intArrayOf(0, amp, 0) // steady
    }
    if (Build.VERSION.SDK_INT >= 26) {
      vib.vibrate(VibrationEffect.createWaveform(timings, amps, 0))
    } else {
      @Suppress("DEPRECATION") vib.vibrate(timings, 0)
    }
  }

  /** Long-poll みゅ's server for the signed stop command while ringing. */
  private fun startStopPolling() {
    if (pollThread?.isAlive == true) return
    pollThread = Thread {
      var backoffMs = 2_000L
      while (ringing && AlarmStore.ringing(this) != null) {
        val session = AlarmStore.ringing(this)?.sessionId ?: ""
        val startedAt = System.currentTimeMillis()
        val stopped = RemoteClient.pollStopOnce(this, session)
        if (stopped) break
        // A poll that was held by the server (long-poll) re-polls
        // immediately, like the resident service, so the stop gap is
        // one RTT. Only fast failures (offline / server error) back
        // off. This runs on its own thread and endpoint, so it never
        // contends with the resident set-command poll.
        if (System.currentTimeMillis() - startedAt < 3_000) {
          try {
            Thread.sleep(backoffMs)
          } catch (e: InterruptedException) {
            break
          }
          backoffMs = minOf(backoffMs * 2, 30_000L)
        } else {
          backoffMs = 2_000L
        }
      }
    }.apply {
      isDaemon = true
      name = "myu-stop-poll"
      start()
    }
  }

  private fun stopRinging() {
    ringing = false
    pollThread?.interrupt()
    pollThread = null
    handler.removeCallbacks(fadeStep)
    player?.let {
      try {
        it.stop()
      } catch (ignored: Exception) {
      }
      it.release()
    }
    player = null
    vibrator?.cancel()
    vibrator = null
    wakeLock?.let { if (it.isHeld) it.release() }
    stopForeground(STOP_FOREGROUND_REMOVE)
  }

  override fun onDestroy() {
    stopRinging()
    super.onDestroy()
  }

  companion object {
    const val ACTION_START = "jp.dino3616.myualarm.START_RING"
    const val ACTION_STOP = "jp.dino3616.myualarm.STOP_RING"
    private const val CHANNEL = "ring"
    private const val NOTIF_ID = 1
  }
}
