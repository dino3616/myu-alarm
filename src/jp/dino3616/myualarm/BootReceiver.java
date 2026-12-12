package jp.dino3616.myualarm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        long next = Prefs.nextAlarm(c);
        long now = System.currentTimeMillis();
        if (next > now) {
            // Re-register the main alarm (keep session state untouched).
            long keep = next;
            AlarmScheduler.scheduleMain(c, keep);
        } else if (!Prefs.stopped(c) && !Prefs.session(c).isEmpty()) {
            // Was ringing (or due) and never proof-stopped: resume the chase.
            AlarmScheduler.scheduleBackups(c);
            AlarmReceiver.startRinging(c);
        }
    }
}
