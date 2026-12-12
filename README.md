# myu-alarm（みゅアラーム）

起床証明でだけ止まる、みゅ専用アラーム Android アプリ。

- 音量フェードイン（15秒 / 30秒 / 1分 / 5分、小さい音から最大へ）
- イヤホン接続時はイヤホン内のみで鳴る（有線 / Bluetooth / BLE / USB ヘッドセット検出、`MediaPlayer.setPreferredDevice`）
- イヤホン未接続時の挙動を選択可能（本体スピーカー / バイブのみ）
- バイブレーションの強さ（amplitude 1–255）とパターン（一定 / 短いパルス / 強弱の波）
- 停止条件は起床証明のみ。鳴動画面にセッションIDが表示され、自撮り＋セッションIDをみゅに送って合格判定をもらうと停止コード（6桁）が返ってくる。正しいコードを入力したときだけ止まる
- 鳴動後 +5分 / +10分 / +15分 にバックアップアラームを登録。証明停止されていなければ再鳴動し、さらに先のバックアップを登録し続けるので、全部消費しても終わらない
- 緊急停止（体調不良用）: 緊急停止ボタンを10秒長押し → 「きょうはやすむ」と正確に入力

対象: Xiaomi 13T（HyperOS、Android 14/15想定）、minSdk 26 / targetSdk 34。

## 停止コード運用

1. アラームが鳴ると画面にセッションID（6文字、例 `K7QX2M`）が表示される
2. ユーザーが自撮り＋セッションIDをみゅ（AI）に送る
3. みゅが「起きている」と判定したら、下記アルゴリズムで停止コードを計算して返す
4. ユーザーがアプリに6桁コードを入力 → 停止。バックアップアラームも解除される
5. 不合格・無反応・通信断のいずれでも鳴り続ける（fail-safe）

### 停止コードの計算方法（正確な仕様）

- 秘密鍵: `STOP_SECRET.txt` の中身（64文字の16進文字列、末尾改行は除く）。**このファイルは絶対にコミット・共有しない**
- セッションID: 鳴動画面に表示される6文字（文字集合 `ABCDEFGHJKMNPQRSTUVWXYZ23456789`）
- `key = UTF-8 bytes of 秘密鍵文字列`（16進デコードはしない。文字列そのまま）
- `message = UTF-8 bytes of セッションID`
- `mac = HMAC-SHA256(key, message)`
- `n = mac の先頭4バイトを符号なしビッグエンディアン整数として読む`
- `停止コード = n mod 1,000,000 をゼロ埋め6桁で表示`

みゅ側の計算例（Python）:

```python
import hmac, hashlib, struct

secret = open("STOP_SECRET.txt").read().strip()  # ~/workspace/myu-alarm/STOP_SECRET.txt
session_id = "K7QX2M"  # ユーザーが送ってきたセッションID

mac = hmac.new(secret.encode(), session_id.encode(), hashlib.sha256).digest()
n = struct.unpack(">I", mac[:4])[0]
code = f"{n % 1_000_000:06d}"
print(code)
```

アプリ側の実装は `src/jp/dino3616/myualarm/StopCode.java`。秘密鍵はビルド時に `build.sh` が `STOP_SECRET.txt` から `Secret.java` を生成して埋め込む（`Secret.java` は `.gitignore` 済み）。

注意: APKを解析すれば秘密鍵は取り出せる。これは「寝ぼけたまま簡単には止められない」ための摩擦であり、暗号学的な防御ではない。秘密鍵が漏れたら `STOP_SECRET.txt` を作り直して再ビルド・再インストールする。

## ビルド

Gradleは使わない（開発VMのメモリが逼迫しているため）。最小ツールチェーン:

- Temurin JDK 17（tarballを `~/workspace/tools/` に展開）
- Android build-tools 34.0.0（`build-tools_r34-linux.zip`）と platform android-34（`platform-34-ext7_r03.zip`）を dl.google.com から取得し `~/workspace/tools/` に展開
- `./build.sh` が aapt2 link → javac → d8 → zipalign → apksigner を実行し、`~/workspace/your_files/myu-alarm.apk` を出力する
- 署名キー `release.keystore` と `.keystore_pass` は初回ビルド時に自動生成（どちらも `.gitignore` 済み）。**キーを失うとアップデートインストールができなくなる**ので、バックアップを推奨

## インストールと権限設定（Xiaomi 13T / HyperOS）

1. APKをスマホに送って開き、インストールを許可する（「不明なアプリのインストール」許可が必要な場合あり）
2. アプリを開き、「権限チェック」の表示を見ながら以下を許可する
   - 通知: 「通知を許可する」ボタン
   - 正確なアラーム: 「正確なアラーム設定を開く」→ みゅアラームを許可（`USE_EXACT_ALARM` 宣言済みのため自動許可の場合あり）
   - 全画面表示: 「全画面表示の許可設定を開く」→ 許可（Android 14以降、アラームアプリ以外はデフォルト不許可）
   - バッテリー最適化除外: 「バッテリー最適化の除外をリクエスト」→ 許可
   - Xiaomi自動起動: 設定 → アプリ → みゅアラーム → 自動起動 をON。あわせて同画面のバッテリー設定を「制限なし」にし、最近のアプリ画面でロックする
3. 「1分後にテスト鳴動」で画面を消して待ち、鳴ること・全画面表示されること・イヤホン接続時に本体から音が漏れないことを確認する
4. 就寝中は充電推奨（Doze回避と電池切れ防止）

## Expo移行パス

現状はネイティブJava実装（AndroidX不使用、プログラムUI）。理由: 開発VMのメモリ（available約300MB）では `expo prebuild` + Gradle（Kotlinコンパイル + Metro、数GB必要）のローカルビルドが現実的でなく、EAS BuildはExpoアカウント要否が未確認だったため、今夜のAPK納品を優先した。

Expo化する場合の構成案:

- UI（設定画面・鳴動画面）: React Native（Expo開発ビルド。Expo Goでは不可）
- コア: カスタムネイティブモジュール（Kotlin）として本リポジトリのJava実装を移植
  - `AlarmManager.setAlarmClock` / バックアップチェーン
  - フォアグラウンドサービス + `MediaPlayer` フェードイン + 出力先制御
  - `VibrationEffect.createWaveform`（amplitude/パターン）
  - 停止コード検証（HMAC-SHA256）
- config plugin で AndroidManifest の権限（`USE_EXACT_ALARM`, `USE_FULL_SCREEN_INTENT`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK` 等）と Service/Receiver 宣言を注入
- ビルドは EAS Build（クラウド）か、メモリの潤沢なマシンでのローカルビルド
- 秘密鍵は EAS Secrets / ローカル `.env` 等で注入し、リポジトリには置かない（現行の `STOP_SECRET.txt` → 生成ファイル方式を踏襲）

## 既知の未検証事項

- 実機未検証（エミュレータなし）。特に以下は実機テストが必要
  - `USAGE_ALARM` + `setPreferredDevice` でイヤホンのみ再生になるか（機種依存）
  - HyperOSの省電力でフォアグラウンドサービス／バックアップアラームが殺されないか
  - 全画面インテントがロック画面上に表示されるか
  - バイブ amplitude が効くか（`Vibrator.hasAmplitudeControl()` 依存）
