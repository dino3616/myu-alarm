package jp.dino3616.myualarm;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

public class RingActivity extends Activity {
    private TextView sessionView;
    private TextView elapsedView;
    private EditText codeInput;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long pressStart = 0L;
    private boolean emergencyArmed = false;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            long start = Prefs.ringStart(RingActivity.this);
            if (start > 0) {
                long sec = (System.currentTimeMillis() - start) / 1000;
                elapsedView.setText("鳴動中 " + (sec / 60) + "分" + (sec % 60) + "秒");
            }
            handler.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setPadding(64, 96, 64, 64);
        root.setBackgroundColor(Color.rgb(18, 18, 24));

        TextView title = text("起きて", 40, Color.WHITE);
        root.addView(title);

        TextView guide = text("自撮りと下のセッションIDをみゅに送って。\n合格したら停止コードが返ってくる。", 16, Color.LTGRAY);
        root.addView(guide);

        sessionView = text(Prefs.session(this), 56, Color.rgb(255, 209, 102));
        sessionView.setPadding(0, 48, 0, 8);
        root.addView(sessionView);

        elapsedView = text("", 14, Color.GRAY);
        root.addView(elapsedView);

        codeInput = new EditText(this);
        codeInput.setHint("停止コード（6桁）");
        codeInput.setInputType(InputType.TYPE_CLASS_NUMBER);
        codeInput.setGravity(Gravity.CENTER);
        codeInput.setTextSize(28);
        codeInput.setTextColor(Color.WHITE);
        codeInput.setHintTextColor(Color.GRAY);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, 64, 0, 24);
        codeInput.setLayoutParams(lp);
        root.addView(codeInput);

        Button stop = new Button(this);
        stop.setText("停止コードで止める");
        stop.setTextSize(20);
        stop.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String input = codeInput.getText().toString();
                if (StopCode.verify(Prefs.session(RingActivity.this), input)) {
                    proofStop();
                } else {
                    Toast.makeText(RingActivity.this, "コードが違う。まだ起きてない扱い。",
                            Toast.LENGTH_LONG).show();
                    codeInput.setText("");
                }
            }
        });
        root.addView(stop);

        final Button emergency = new Button(this);
        emergency.setText("緊急停止（10秒長押し）");
        emergency.setTextSize(14);
        emergency.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View v, MotionEvent e) {
                if (e.getAction() == MotionEvent.ACTION_DOWN) {
                    pressStart = System.currentTimeMillis();
                    emergencyArmed = true;
                    handler.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            if (emergencyArmed
                                    && System.currentTimeMillis() - pressStart >= 10_000) {
                                emergencyArmed = false;
                                showEmergencyPhrase();
                            }
                        }
                    }, 10_000);
                } else if (e.getAction() == MotionEvent.ACTION_UP
                        || e.getAction() == MotionEvent.ACTION_CANCEL) {
                    emergencyArmed = false;
                }
                return false;
            }
        });
        LinearLayout.LayoutParams elp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        elp.setMargins(0, 96, 0, 0);
        emergency.setLayoutParams(elp);
        root.addView(emergency);

        setContentView(root);
    }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private void showEmergencyPhrase() {
        final EditText input = new EditText(this);
        input.setHint("きょうはやすむ");
        new AlertDialog.Builder(this)
                .setTitle("緊急停止")
                .setMessage("体調不良用。「きょうはやすむ」と正確に入力すると止まる。")
                .setView(input)
                .setPositiveButton("止める", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int w) {
                        if ("きょうはやすむ".equals(input.getText().toString().trim())) {
                            proofStop();
                        } else {
                            Toast.makeText(RingActivity.this, "フレーズが違う。",
                                    Toast.LENGTH_LONG).show();
                        }
                    }
                })
                .setNegativeButton("やめる", null)
                .show();
    }

    private void proofStop() {
        Prefs.put(this, Prefs.KEY_STOPPED, true);
        Prefs.put(this, Prefs.KEY_SESSION, "");
        AlarmScheduler.cancelBackups(this);
        Intent svc = new Intent(this, AlarmService.class).setAction(AlarmService.ACTION_STOP);
        startService(svc);
        Toast.makeText(this, "おはよう。停止した。", Toast.LENGTH_LONG).show();
        finish();
    }

    @Override
    protected void onResume() {
        super.onResume();
        sessionView.setText(Prefs.session(this));
        handler.post(tick);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(tick);
        super.onPause();
    }

    @Override
    public void onBackPressed() {
        // Back does not dismiss the ring screen.
    }
}
