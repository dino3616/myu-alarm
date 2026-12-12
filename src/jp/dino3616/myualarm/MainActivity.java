package jp.dino3616.myualarm;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.View;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.TimePicker;
import android.widget.Toast;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

public class MainActivity extends Activity {
    private static final int[] FADE_VALUES = {15, 30, 60, 300};
    private static final String[] FADE_LABELS = {"15秒", "30秒", "1分", "5分"};
    private static final String[] PATTERN_LABELS = {"一定", "短いパルス", "強弱の波"};
    private static final String[] NO_EARPHONE_LABELS = {"本体スピーカーで鳴らす", "バイブのみ"};

    private TimePicker timePicker;
    private TextView nextView;
    private TextView permView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(48, 48, 48, 48);

        root.addView(label("みゅアラーム", 28));
        root.addView(label("起床証明（自撮り→みゅ判定→停止コード）でだけ止まるアラーム", 14));

        timePicker = new TimePicker(this);
        timePicker.setIs24HourView(true);
        root.addView(timePicker);

        Button setBtn = button("この時刻にセット");
        setBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { setAlarmFromPicker(); }
        });
        root.addView(setBtn);

        Button testBtn = button("1分後にテスト鳴動");
        testBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                long at = System.currentTimeMillis() + 60_000L;
                AlarmScheduler.scheduleMain(MainActivity.this, at);
                refresh();
                toast("1分後に鳴る。画面を消して待ってみて。");
            }
        });
        root.addView(testBtn);

        Button cancelBtn = button("アラーム取消");
        cancelBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                AlarmScheduler.cancelMain(MainActivity.this);
                refresh();
                toast("取り消した。");
            }
        });
        root.addView(cancelBtn);

        nextView = label("", 16);
        root.addView(nextView);

        root.addView(label("音量フェードイン時間", 16));
        root.addView(spinner(FADE_LABELS, indexOf(FADE_VALUES, Prefs.fadeSec(this)),
                new AdapterView.OnItemSelectedListener() {
                    @Override public void onItemSelected(AdapterView<?> p, View v, int pos, long id) {
                        Prefs.put(MainActivity.this, Prefs.KEY_FADE_SEC, FADE_VALUES[pos]);
                    }
                    @Override public void onNothingSelected(AdapterView<?> p) {}
                }));

        final TextView ampLabel = label("バイブの強さ: " + Prefs.vibAmp(this), 16);
        root.addView(ampLabel);
        SeekBar amp = new SeekBar(this);
        amp.setMax(254);
        amp.setProgress(Math.max(0, Prefs.vibAmp(this) - 1));
        amp.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int progress, boolean fromUser) {
                int v = progress + 1;
                Prefs.put(MainActivity.this, Prefs.KEY_VIB_AMP, v);
                ampLabel.setText("バイブの強さ: " + v);
            }
            @Override public void onStartTrackingTouch(SeekBar s) {}
            @Override public void onStopTrackingTouch(SeekBar s) {}
        });
        root.addView(amp);

        root.addView(label("バイブパターン", 16));
        root.addView(spinner(PATTERN_LABELS, Prefs.vibPattern(this),
                new AdapterView.OnItemSelectedListener() {
                    @Override public void onItemSelected(AdapterView<?> p, View v, int pos, long id) {
                        Prefs.put(MainActivity.this, Prefs.KEY_VIB_PATTERN, pos);
                    }
                    @Override public void onNothingSelected(AdapterView<?> p) {}
                }));

        final Switch ear = new Switch(this);
        ear.setText("イヤホン接続時はイヤホン内のみで鳴らす");
        ear.setChecked(Prefs.earphoneOnly(this));
        ear.setOnCheckedChangeListener(new android.widget.CompoundButton.OnCheckedChangeListener() {
            @Override public void onCheckedChanged(android.widget.CompoundButton b, boolean checked) {
                Prefs.put(MainActivity.this, Prefs.KEY_EARPHONE_ONLY, checked);
            }
        });
        root.addView(ear);

        root.addView(label("イヤホン未接続時", 16));
        root.addView(spinner(NO_EARPHONE_LABELS, Prefs.noEarphone(this),
                new AdapterView.OnItemSelectedListener() {
                    @Override public void onItemSelected(AdapterView<?> p, View v, int pos, long id) {
                        Prefs.put(MainActivity.this, Prefs.KEY_NO_EARPHONE, pos);
                    }
                    @Override public void onNothingSelected(AdapterView<?> p) {}
                }));

        root.addView(label("権限チェック", 20));
        permView = label("", 14);
        root.addView(permView);

        Button notifBtn = button("通知を許可する");
        notifBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                if (Build.VERSION.SDK_INT >= 33) {
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
                } else {
                    toast("このAndroidでは通知権限は不要。");
                }
            }
        });
        root.addView(notifBtn);

        Button exactBtn = button("正確なアラーム設定を開く");
        exactBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                if (Build.VERSION.SDK_INT >= 31) {
                    Intent i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:" + getPackageName()));
                    try { startActivity(i); } catch (Exception e) { openAppSettings(); }
                } else toast("このAndroidでは不要。");
            }
        });
        root.addView(exactBtn);

        Button fullBtn = button("全画面表示の許可設定を開く");
        fullBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                if (Build.VERSION.SDK_INT >= 34) {
                    Intent i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                            Uri.parse("package:" + getPackageName()));
                    try { startActivity(i); } catch (Exception e) { openAppSettings(); }
                } else toast("このAndroidでは自動で許可される。");
            }
        });
        root.addView(fullBtn);

        Button battBtn = button("バッテリー最適化の除外をリクエスト");
        battBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:" + getPackageName()));
                try { startActivity(i); } catch (Exception e) { openAppSettings(); }
            }
        });
        root.addView(battBtn);

        Button appBtn = button("アプリ設定を開く（自動起動はここから）");
        appBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { openAppSettings(); }
        });
        root.addView(appBtn);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(root);
        setContentView(scroll);
        refresh();
    }

    private void setAlarmFromPicker() {
        int hour = Build.VERSION.SDK_INT >= 23 ? timePicker.getHour() : timePicker.getCurrentHour();
        int min = Build.VERSION.SDK_INT >= 23 ? timePicker.getMinute() : timePicker.getCurrentMinute();
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, min);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        if (cal.getTimeInMillis() <= System.currentTimeMillis()) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }
        AlarmScheduler.scheduleMain(this, cal.getTimeInMillis());
        refresh();
        toast("セットした: " + fmt(cal.getTimeInMillis()));
    }

    private void refresh() {
        long next = Prefs.nextAlarm(this);
        nextView.setText(next > 0 ? "次回アラーム: " + fmt(next) : "次回アラーム: なし");

        StringBuilder sb = new StringBuilder();
        if (Build.VERSION.SDK_INT >= 33) {
            boolean ok = checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
            sb.append("通知: ").append(ok ? "許可済み" : "未許可").append("\n");
        }
        sb.append("正確なアラーム: ").append(AlarmScheduler.canExact(this) ? "可" : "不可").append("\n");
        if (Build.VERSION.SDK_INT >= 34) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            boolean ok = nm != null && nm.canUseFullScreenIntent();
            sb.append("全画面表示: ").append(ok ? "許可済み" : "未許可").append("\n");
        }
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        boolean ignoring = pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
        sb.append("バッテリー最適化除外: ").append(ignoring ? "済み" : "未設定").append("\n");
        sb.append("Xiaomi自動起動: 設定→アプリ→みゅアラーム→自動起動 をONに");
        permView.setText(sb.toString());
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    private void openAppSettings() {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getPackageName()));
        startActivity(i);
    }

    private TextView label(String s, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setPadding(0, 24, 0, 8);
        return t;
    }

    private Button button(String s) {
        Button b = new Button(this);
        b.setText(s);
        return b;
    }

    private Spinner spinner(String[] items, int selected,
                            AdapterView.OnItemSelectedListener listener) {
        Spinner sp = new Spinner(this);
        sp.setAdapter(new ArrayAdapter<String>(this,
                android.R.layout.simple_spinner_dropdown_item, items));
        sp.setSelection(Math.max(0, Math.min(selected, items.length - 1)));
        sp.setOnItemSelectedListener(listener);
        return sp;
    }

    private int indexOf(int[] arr, int v) {
        for (int i = 0; i < arr.length; i++) if (arr[i] == v) return i;
        return 2;
    }

    private String fmt(long ms) {
        return new SimpleDateFormat("M月d日 HH:mm", Locale.JAPAN).format(new Date(ms));
    }

    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_LONG).show(); }
}
