package jp.dino3616.myualarm;

import android.content.Context;
import android.content.SharedPreferences;

public final class Prefs {
    private static final String NAME = "myu_alarm";

    public static final String KEY_FADE_SEC = "fade_sec";          // 15/30/60/300
    public static final String KEY_VIB_AMP = "vib_amp";            // 1..255
    public static final String KEY_VIB_PATTERN = "vib_pattern";    // 0,1,2
    public static final String KEY_EARPHONE_ONLY = "earphone_only"; // boolean
    public static final String KEY_NO_EARPHONE = "no_earphone";    // 0=speaker,1=vibrate only
    public static final String KEY_NEXT_ALARM = "next_alarm";      // epoch millis, 0=none
    public static final String KEY_SESSION = "session";            // session id or ""
    public static final String KEY_STOPPED = "stopped";            // proof stop flag
    public static final String KEY_RING_START = "ring_start";      // epoch millis

    private Prefs() {}

    public static SharedPreferences get(Context c) {
        return c.getSharedPreferences(NAME, Context.MODE_PRIVATE);
    }

    public static int fadeSec(Context c) { return get(c).getInt(KEY_FADE_SEC, 60); }
    public static int vibAmp(Context c) { return get(c).getInt(KEY_VIB_AMP, 200); }
    public static int vibPattern(Context c) { return get(c).getInt(KEY_VIB_PATTERN, 0); }
    public static boolean earphoneOnly(Context c) { return get(c).getBoolean(KEY_EARPHONE_ONLY, true); }
    public static int noEarphone(Context c) { return get(c).getInt(KEY_NO_EARPHONE, 0); }
    public static long nextAlarm(Context c) { return get(c).getLong(KEY_NEXT_ALARM, 0L); }
    public static String session(Context c) { return get(c).getString(KEY_SESSION, ""); }
    public static boolean stopped(Context c) { return get(c).getBoolean(KEY_STOPPED, true); }
    public static long ringStart(Context c) { return get(c).getLong(KEY_RING_START, 0L); }

    public static void put(Context c, String key, int v) { get(c).edit().putInt(key, v).apply(); }
    public static void put(Context c, String key, boolean v) { get(c).edit().putBoolean(key, v).apply(); }
    public static void put(Context c, String key, long v) { get(c).edit().putLong(key, v).apply(); }
    public static void put(Context c, String key, String v) { get(c).edit().putString(key, v).apply(); }
}
