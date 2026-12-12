package jp.dino3616.myualarm;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

public final class AlarmScheduler {
    public static final String ACTION_MAIN = "jp.dino3616.myualarm.MAIN";
    public static final String ACTION_BACKUP = "jp.dino3616.myualarm.BACKUP";

    private static final int RC_MAIN = 100;
    private static final int[] RC_BACKUPS = {101, 102, 103};

    private AlarmScheduler() {}

    private static PendingIntent pending(Context c, String action, int rc) {
        Intent i = new Intent(c, AlarmReceiver.class).setAction(action);
        return PendingIntent.getBroadcast(c, rc, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    public static boolean canExact(Context c) {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    /** Schedule the main wake-up alarm. Clears any previous session/stopped state. */
    public static void scheduleMain(Context c, long triggerAtMillis) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        cancelBackups(c);
        Prefs.put(c, Prefs.KEY_NEXT_ALARM, triggerAtMillis);
        Prefs.put(c, Prefs.KEY_SESSION, "");
        Prefs.put(c, Prefs.KEY_STOPPED, false);
        Intent show = new Intent(c, MainActivity.class);
        PendingIntent showPi = PendingIntent.getActivity(c, 0, show,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        try {
            am.setAlarmClock(new AlarmManager.AlarmClockInfo(triggerAtMillis, showPi),
                    pending(c, ACTION_MAIN, RC_MAIN));
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis,
                    pending(c, ACTION_MAIN, RC_MAIN));
        }
    }

    public static void cancelMain(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(pending(c, ACTION_MAIN, RC_MAIN));
        cancelBackups(c);
        Prefs.put(c, Prefs.KEY_NEXT_ALARM, 0L);
        Prefs.put(c, Prefs.KEY_STOPPED, true);
        Prefs.put(c, Prefs.KEY_SESSION, "");
    }

    /** Backups at +5/+10/+15 minutes from now. Each backup that fires while
     *  not proof-stopped schedules another one +15 min out, so the chain
     *  never runs out (see AlarmReceiver). */
    public static void scheduleBackups(Context c) {
        long now = System.currentTimeMillis();
        scheduleBackupAt(c, now + 5 * 60_000L, RC_BACKUPS[0]);
        scheduleBackupAt(c, now + 10 * 60_000L, RC_BACKUPS[1]);
        scheduleBackupAt(c, now + 15 * 60_000L, RC_BACKUPS[2]);
    }

    public static void scheduleChaseBackup(Context c) {
        long now = System.currentTimeMillis();
        int rc = 200 + (int) ((now / 60_000L) % 50);
        scheduleBackupAt(c, now + 15 * 60_000L, rc);
    }

    private static void scheduleBackupAt(Context c, long at, int rc) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        try {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_BACKUP, rc));
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, ACTION_BACKUP, rc));
        }
    }

    public static void cancelBackups(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        for (int rc : RC_BACKUPS) am.cancel(pending(c, ACTION_BACKUP, rc));
        for (int rc = 200; rc < 250; rc++) am.cancel(pending(c, ACTION_BACKUP, rc));
    }
}
