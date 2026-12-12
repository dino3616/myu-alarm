package jp.dino3616.myualarm

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

/**
 * Full-screen ringing UI. Deliberately native (not React Native):
 * it must appear over the lock screen even if the JS bundle is cold.
 */
class RingActivity : Activity() {
  private val handler = Handler(Looper.getMainLooper())
  private lateinit var sessionView: TextView
  private lateinit var elapsedView: TextView

  private val ticker = object : Runnable {
    override fun run() {
      val start = Prefs.ringStart(this@RingActivity)
      if (start > 0) {
        val sec = (System.currentTimeMillis() - start) / 1000
        elapsedView.text = "鳴動中 ${sec / 60}分${sec % 60}秒"
      }
      sessionView.text = AlarmStore.ringing(this@RingActivity)?.sessionId ?: ""
      handler.postDelayed(this, 1000)
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.addFlags(
      WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
        WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
    )

    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(48, 96, 48, 48)
      setBackgroundColor(Color.rgb(17, 17, 17))
    }

    root.addView(text("みゅアラーム", 32, Color.WHITE))
    elapsedView = text("", 16, Color.LTGRAY)
    root.addView(elapsedView)
    root.addView(
      text("自撮りと下のセッションIDをみゅに送って。\n合格したら停止コードが返ってくる。", 16, Color.LTGRAY)
    )
    sessionView = text(AlarmStore.ringing(this)?.sessionId ?: "", 56, Color.rgb(255, 209, 102)).apply {
      setPadding(0, 48, 0, 8)
    }
    root.addView(sessionView)

    val codeInput = EditText(this).apply {
      hint = "停止コード（6桁）"
      textSize = 28f
      setTextColor(Color.WHITE)
      setHintTextColor(Color.GRAY)
      gravity = Gravity.CENTER
      inputType = InputType.TYPE_CLASS_NUMBER
    }
    root.addView(codeInput)

    val stop = Button(this).apply {
      text = "停止コードで止める"
      textSize = 20f
      setOnClickListener {
        val input = codeInput.text.toString()
        if (StopCode.verify(AlarmStore.ringing(this@RingActivity)?.sessionId, input)) {
          AlarmScheduler.proofStop(this@RingActivity)
          Toast.makeText(this@RingActivity, "合格。おはよう。", Toast.LENGTH_LONG).show()
          finish()
        } else {
          Toast.makeText(this@RingActivity, "コードが違う。まだ起きてない扱い。", Toast.LENGTH_LONG).show()
          codeInput.setText("")
        }
      }
    }
    root.addView(stop)

    val emergency = Button(this).apply {
      text = "緊急停止（10秒長押し）"
      textSize = 14f
    }
    var pressStart = 0L
    val emergencyRunnable = Runnable {
      if (System.currentTimeMillis() - pressStart >= 10_000) showEmergencyDialog()
    }
    emergency.setOnTouchListener { _, e ->
      when (e.action) {
        MotionEvent.ACTION_DOWN -> {
          pressStart = System.currentTimeMillis()
          handler.postDelayed(emergencyRunnable, 10_000)
          true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          handler.removeCallbacks(emergencyRunnable)
          true
        }
        else -> false
      }
    }
    root.addView(emergency)

    setContentView(root)
  }

  private fun showEmergencyDialog() {
    val input = EditText(this).apply { hint = "きょうはやすむ" }
    AlertDialog.Builder(this)
      .setTitle("緊急停止")
      .setMessage("体調不良用。「きょうはやすむ」と正確に入力すると止まる。")
      .setView(input)
      .setPositiveButton("止める") { _, _ ->
        if (input.text.toString().trim() == "きょうはやすむ") {
          AlarmScheduler.stopAll(this)
          AlarmScheduler.confirmAwake(this)
          finish()
        } else {
          Toast.makeText(this, "入力が違う。", Toast.LENGTH_LONG).show()
        }
      }
      .setNegativeButton("やめる", null)
      .show()
  }

  private fun text(s: String, sp: Int, color: Int): TextView = TextView(this).apply {
    text = s
    textSize = sp.toFloat()
    setTextColor(color)
    gravity = Gravity.CENTER
  }

  override fun onResume() {
    super.onResume()
    handler.post(ticker)
  }

  override fun onPause() {
    handler.removeCallbacks(ticker)
    super.onPause()
  }

  @Deprecated("Back must not dismiss the ringing screen")
  override fun onBackPressed() {
    // Intentionally ignored: proof code or emergency stop only.
  }
}
