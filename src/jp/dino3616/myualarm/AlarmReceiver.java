package jp.dino3616.myualarm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        String action = intent.getAction();
        if (AlarmScheduler.ACTION_MAIN.equals(action)) {
            // Fresh session for this wake-up.
            Prefs.put(c, Prefs.KEY_SESSION, StopCode.newSessionId());
            Prefs.put(c, Prefs.KEY_STOPPED, false);
            Prefs.put(c, Prefs.KEY_RING_START, System.currentTimeMillis());
            Prefs.put(c, Prefs.KEY_NEXT_ALARM, 0L);
            AlarmScheduler.scheduleBackups(c);
            startRinging(c);
        } else if (AlarmScheduler.ACTION_BACKUP.equals(action)) {
            if (Prefs.stopped(c)) return; // proof stop already done
            if (Prefs.session(c).isEmpty()) {
                Prefs.put(c, Prefs.KEY_SESSION, StopCode.newSessionId());
                Prefs.put(c, Prefs.KEY_RING_START, System.currentTimeMillis());
            }
            // Keep the chase alive indefinitely until proof stop.
            AlarmScheduler.scheduleChaseBackup(c);
            startRinging(c);
        }
    }

    static void startRinging(Context c) {
        Intent svc = new Intent(c, AlarmService.class).setAction(AlarmService.ACTION_START);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(svc);
        else c.startService(svc);
    }
}
