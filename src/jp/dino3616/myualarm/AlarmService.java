package jp.dino3616.myualarm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;

public class AlarmService extends Service {
    public static final String ACTION_START = "jp.dino3616.myualarm.START_RING";
    public static final String ACTION_STOP = "jp.dino3616.myualarm.STOP_RING";

    private static final String CHANNEL = "ring";
    private static final int NOTIF_ID = 1;

    private MediaPlayer player;
    private Vibrator vibrator;
    private PowerManager.WakeLock wakeLock;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long fadeStartMs;
    private boolean ringing = false;

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            stopRinging();
            stopSelf();
            return START_NOT_STICKY;
        }
        startForegroundWithNotification();
        if (!ringing) {
            ringing = true;
            acquireWakeLock();
            startVibration();
            startSound();
            openRingScreen();
        }
        // If the system kills us while not proof-stopped, come back.
        return START_STICKY;
    }

    private void startForegroundWithNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL, "アラーム鳴動", NotificationManager.IMPORTANCE_HIGH);
            ch.setSound(null, null);
            ch.enableVibration(false);
            nm.createNotificationChannel(ch);
        }
        Intent full = new Intent(this, RingActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent fullPi = PendingIntent.getActivity(this, 1, full,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);
        Notification n = b
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("みゅアラーム")
                .setContentText("起きて、自撮りとセッションIDをみゅに送って")
                .setCategory(Notification.CATEGORY_ALARM)
                .setOngoing(true)
                .setFullScreenIntent(fullPi, true)
                .setContentIntent(fullPi)
                .build();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIF_ID, n);
        }
    }

    private void openRingScreen() {
        Intent i = new Intent(this, RingActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        try { startActivity(i); } catch (Exception ignored) {
            // Background activity start may be blocked; the full-screen
            // notification intent is the primary path.
        }
    }

    private void acquireWakeLock() {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm == null) return;
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "myualarm:ring");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(60 * 60 * 1000L); // 1h max; backups re-acquire
    }

    private AudioDeviceInfo findHeadset() {
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (am == null) return null;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            switch (d.getType()) {
                case AudioDeviceInfo.TYPE_WIRED_HEADSET:
                case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
                case AudioDeviceInfo.TYPE_BLE_HEADSET:
                case AudioDeviceInfo.TYPE_USB_HEADSET:
                case AudioDeviceInfo.TYPE_HEARING_AID:
                    return d;
                default:
                    break;
            }
        }
        return null;
    }

    private void startSound() {
        AudioDeviceInfo headset = findHeadset();
        boolean earphoneOnly = Prefs.earphoneOnly(this);
        if (earphoneOnly && headset == null && Prefs.noEarphone(this) == 1) {
            return; // vibrate only when no earphones
        }
        Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        if (uri == null) return;
        try {
            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            if (earphoneOnly && headset != null) {
                player.setPreferredDevice(headset);
            }
            player.setDataSource(this, uri);
            player.setLooping(true);
            player.setVolume(0.01f, 0.01f);
            player.prepare();
            player.start();
            fadeStartMs = System.currentTimeMillis();
            handler.post(fadeStep);
        } catch (Exception e) {
            if (player != null) { try { player.release(); } catch (Exception ignored) {} player = null; }
        }
    }

    private final Runnable fadeStep = new Runnable() {
        @Override
        public void run() {
            if (player == null || !ringing) return;
            long totalMs = Math.max(1, Prefs.fadeSec(AlarmService.this)) * 1000L;
            float p = Math.min(1f, (System.currentTimeMillis() - fadeStartMs) / (float) totalMs);
            float v = (float) Math.pow(p, 1.5); // gentle start, firm finish
            v = Math.max(0.01f, v);
            try { player.setVolume(v, v); } catch (Exception ignored) {}
            if (p < 1f) handler.postDelayed(this, 250);
        }
    };

    private void startVibration() {
        vibrator = (Vibrator) getSystemService(VIBRATOR_SERVICE);
        if (vibrator == null || !vibrator.hasVibrator()) return;
        int amp = Math.max(1, Math.min(255, Prefs.vibAmp(this)));
        long[] timings;
        int[] amps;
        switch (Prefs.vibPattern(this)) {
            case 1: // short pulses
                timings = new long[]{0, 300, 200, 300, 200, 300, 700};
                amps = new int[]{0, amp, 0, amp, 0, amp, 0};
                break;
            case 2: // wave: strong / weak
                timings = new long[]{0, 800, 200, 800, 200, 800, 600};
                amps = new int[]{0, amp, 0, Math.max(1, amp / 3), 0, amp, 0};
                break;
            default: // steady
                timings = new long[]{0, 1000, 500};
                amps = new int[]{0, amp, 0};
                break;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            vibrator.vibrate(VibrationEffect.createWaveform(timings, amps, 0));
        } else {
            vibrator.vibrate(timings, 0);
        }
    }

    private void stopRinging() {
        ringing = false;
        handler.removeCallbacks(fadeStep);
        if (player != null) {
            try { player.stop(); } catch (Exception ignored) {}
            try { player.release(); } catch (Exception ignored) {}
            player = null;
        }
        if (vibrator != null) { vibrator.cancel(); vibrator = null; }
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        stopForeground(true);
    }

    @Override
    public void onDestroy() {
        stopRinging();
        super.onDestroy();
    }
}
