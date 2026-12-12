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
 * Battery design: one HTTPS long-poll (25s hold) per minute at most,
 * no wake lock held between polls. The radio wakes briefly each cycle;
 * that is the cost of autonomy and it can be turned off in settings.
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
        while (running) {
          if (Prefs.residentEnabled(this) && RemoteClient.isConfigured(this)) {
            // Drain queued commands (multiple sets in a row) without
            // waiting a full cycle between them.
            var applied = RemoteClient.pollSetOnce(this)
            var guard = 0
            while (applied && running && guard < 20) {
              applied = RemoteClient.pollSetOnce(this)
              guard++
            }
          }
          // Long-poll already held up to 25s; sleep the rest of the minute.
          try {
            Thread.sleep(35_000)
          } catch (e: InterruptedException) {
            break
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
