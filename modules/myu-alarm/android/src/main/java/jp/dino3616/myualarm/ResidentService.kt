package jp.dino3616.myualarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Resident foreground service so みゅ can set the alarm autonomously
 * while the app window is closed (task-kill included, force-stop
 * excluded — Android forbids restarting after force-stop).
 *
 * Battery design: continuous HTTPS long-polling. Each request is held
 * by the server for up to 25s and the next one starts immediately, so
 * a set command lands within about a second instead of up to a minute.
 * The cost versus the old 1/min cycle is a mostly-idle held connection
 * (about 2.4 requests/min, no wake lock): on Wi-Fi the radio mostly
 * sleeps between DTIM beacons; on mobile data the modem stays in a
 * connected/low-power state longer. Errors back off exponentially
 * (2s -> 60s cap) so a dead network does not spin the radio.
 * See docs/design.md section 10 for the full trade-off.
 */
class ResidentService : Service() {
  @Volatile
  private var running = false
  private var thread: Thread? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      running = false
      stopSelf()
      return START_NOT_STICKY
    }
    startForegroundWithNotification()
    if (!running) {
      running = true
      thread = Thread {
        var backoffMs = 2_000L
        while (running) {
          if (!Prefs.residentEnabled(this) || !RemoteClient.isConfigured(this)) {
            // Nothing to poll for; check again shortly (settings or
            // server config may appear) without spinning.
            if (!sleepInterruptibly(30_000)) break
            continue
          }
          when (RemoteClient.pollSetOnce(this)) {
            // Command applied (or dropped): re-poll immediately to
            // drain a queue of commands sent back to back.
            // No command: the server held the request for the full
            // 25s wait, so re-polling immediately is the long-poll
            // itself, not a busy loop. The only gap is one RTT.
            RemoteClient.PollOutcome.APPLIED,
            RemoteClient.PollOutcome.NO_COMMAND -> backoffMs = 2_000L
            // Offline / server error returns fast; back off so a dead
            // network does not keep the radio hot.
            RemoteClient.PollOutcome.ERROR -> {
              if (!sleepInterruptibly(backoffMs)) break
              backoffMs = minOf(backoffMs * 2, 60_000L)
            }
          }
        }
      }.apply {
        isDaemon = true
        name = "myu-resident-poll"
        start()
      }
    }
    return START_STICKY
  }

  /** Returns false when interrupted (service stopping). */
  private fun sleepInterruptibly(ms: Long): Boolean = try {
    Thread.sleep(ms)
    true
  } catch (e: InterruptedException) {
    false
  }

  override fun onDestroy() {
    running = false
    thread?.interrupt()
    super.onDestroy()
  }

  private fun startForegroundWithNotification() {
    val nm = getSystemService(NOTIFICATION_SERVICE) as? NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      val ch = NotificationChannel(CHANNEL, "みゅとの接続", NotificationManager.IMPORTANCE_LOW)
      ch.setSound(null, null)
      ch.enableVibration(false)
      nm?.createNotificationChannel(ch)
    }
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val pi = PendingIntent.getActivity(
      this, 2, launch,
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
      .setContentText("みゅがセットできるように待機中")
      .setOngoing(true)
      .setContentIntent(pi)
      .build()
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(NOTIF_ID, n)
    }
  }

  companion object {
    const val ACTION_START = "jp.dino3616.myualarm.RESIDENT_START"
    const val ACTION_STOP = "jp.dino3616.myualarm.RESIDENT_STOP"
    private const val CHANNEL = "resident"
    private const val NOTIF_ID = 3

    fun start(c: Context) {
      if (!Prefs.residentEnabled(c)) return
      val svc = Intent(c, ResidentService::class.java).setAction(ACTION_START)
      try {
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(svc) else c.startService(svc)
      } catch (ignored: Exception) {
        // Background FGS start restrictions; next app open / boot retries.
      }
    }

    fun stop(c: Context) {
      val svc = Intent(c, ResidentService::class.java).setAction(ACTION_STOP)
      runCatching { c.startService(svc) }
    }
  }
}
