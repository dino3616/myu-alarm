package jp.dino3616.myualarm

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

/**
 * Snooze guard, activity-observation based.
 *
 * After a proof stop, this service watches for actual phone use
 * (unlock, screen on while unlocked) during the watch window.
 * Each observed activity resets the inactivity timer. If inactivity
 * reaches the threshold inside the window, the alarm rings again
 * with a fresh session and proof is required again. Surviving the
 * window with activity completes the wake-up and disarms the guard.
 *
 * An exact-alarm backstop (ACTION_GUARD) is also scheduled so the
 * check still fires if this service is killed.
 */
class GuardService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var receiver: BroadcastReceiver? = null

  private val tick = object : Runnable {
    override fun run() {
      if (check()) handler.postDelayed(this, TICK_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopSelf()
      return START_NOT_STICKY
    }
    startForegroundWithNotification()
    registerActivityReceiver()
    handler.removeCallbacks(tick)
    handler.post(tick)
    return START_STICKY
  }

  override fun onDestroy() {
    handler.removeCallbacks(tick)
    receiver?.let { runCatching { unregisterReceiver(it) } }
    receiver = null
    super.onDestroy()
  }

  private fun registerActivityReceiver() {
    if (receiver != null) return
    val r = object : BroadcastReceiver() {
      override fun onReceive(c: Context, intent: Intent) {
        when (intent.action) {
          // Unlock is unambiguous operation. Screen-on alone can be a
          // notification waking the display, so it only counts when
          // the keyguard is already unlocked.
          Intent.ACTION_USER_PRESENT -> onActivity()
          Intent.ACTION_SCREEN_ON -> if (!isLocked()) onActivity()
        }
      }
    }
    val filter = IntentFilter().apply {
      addAction(Intent.ACTION_USER_PRESENT)
      addAction(Intent.ACTION_SCREEN_ON)
    }
    if (Build.VERSION.SDK_INT >= 33) {
      registerReceiver(r, filter, RECEIVER_NOT_EXPORTED)
    } else {
      registerReceiver(r, filter)
    }
    receiver = r
  }

  private fun isLocked(): Boolean {
    val km = getSystemService(KEYGUARD_SERVICE) as? KeyguardManager
    return km?.isKeyguardLocked ?: true
  }

  private fun isInteractive(): Boolean {
    val pm = getSystemService(POWER_SERVICE) as? PowerManager
    return pm?.isInteractive ?: false
  }

  private fun onActivity() {
    val alarms = AlarmStore.all(this)
    val rec = alarms.firstOrNull { it.state == AlarmRecord.STATE_GUARDING } ?: return
    rec.guardLastActivity = System.currentTimeMillis()
    AlarmStore.save(this, alarms)
    AlarmScheduler.scheduleGuardBackstop(this, rec)
  }

  /** Returns true while the watch should continue. */
  private fun check(): Boolean {
    val now = System.currentTimeMillis()
    val alarms = AlarmStore.all(this)
    val rec = alarms.firstOrNull { it.state == AlarmRecord.STATE_GUARDING }
    if (rec == null) {
      stopSelf()
      return false
    }
    // Continued use (screen on, unlocked) counts as activity.
    if (isInteractive() && !isLocked()) {
      rec.guardLastActivity = now
      AlarmStore.save(this, alarms)
    }
    if (now >= rec.guardWatchUntil) {
      // Survived the window: wake-up complete.
      AlarmScheduler.confirmAwake(this)
      stopSelf()
      return false
    }
    val thresholdMs = rec.guardInactivityMin * 60_000L
    if (rec.guardLastActivity > 0 && now - rec.guardLastActivity >= thresholdMs) {
      AlarmScheduler.fireGuard(this, rec.id)
      stopSelf()
      return false
    }
    return true
  }

  private fun startForegroundWithNotification() {
    val nm = getSystemService(NOTIFICATION_SERVICE) as? NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      val ch = NotificationChannel(CHANNEL, "二度寝監視", NotificationManager.IMPORTANCE_LOW)
      ch.setSound(null, null)
      ch.enableVibration(false)
      nm?.createNotificationChannel(ch)
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)
    val openPi = PendingIntent.getActivity(
      this, 2, open,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(this, CHANNEL)
    } else {
      @Suppress("DEPRECATION") Notification.Builder(this)
    }
    val n = builder
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("みゅアラーム 二度寝監視中")
      .setContentText("操作が観測できないと、もう一度鳴るよ")
      .setOngoing(true)
      .setContentIntent(openPi)
      .build()
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(NOTIF_ID, n)
    }
  }

  companion object {
    const val ACTION_STOP = "jp.dino3616.myualarm.GUARD_STOP"
    private const val CHANNEL = "myu_guard"
    private const val NOTIF_ID = 2002
    private const val TICK_MS = 30_000L

    fun start(c: Context) {
      val svc = Intent(c, GuardService::class.java)
      if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(svc) else c.startService(svc)
    }

    fun stop(c: Context) {
      val svc = Intent(c, GuardService::class.java).setAction(ACTION_STOP)
      runCatching { c.startService(svc) }
    }
  }
}
