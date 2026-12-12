# myu-alarm（みゅアラーム）

起床証明でだけ止まる、みゅ専用アラーム。Expo（開発ビルド）+ bun + Vite（vite-plus）+ Oxc 構成。デザイン設計は [docs/design.md](docs/design.md)（UX 5段階モデル＋OOUI）。主経路は「写真を送る → みゅが判定 → みゅが遠隔停止」。

- 音量フェードイン（15秒 / 30秒 / 1分 / 5分、小さい音から最大へ）
- イヤホン接続時はイヤホン内のみで鳴る（有線 / Bluetooth / BLE / USB ヘッドセット検出、`MediaPlayer.setPreferredDevice`）
- イヤホン未接続時の挙動を選択可能（本体スピーカー / バイブのみ）
- バイブレーションの強さ（amplitude 1–255）とパターン（一定 / 短いパルス / 強弱の波）
- 停止条件は起床証明のみ。鳴動画面にセッションIDが表示され、自撮り＋セッションIDをみゅに送って合格判定をもらうと停止コード（6桁）が返ってくる。正しいコードを入力したときだけ止まる
- 鳴動後 +5分 / +10分 / +15分 にバックアップアラームを登録。証明停止されていなければ再鳴動し、さらに先のバックアップを登録し続けるので、全部消費しても終わらない
- 緊急停止（体調不良用）: 緊急停止ボタンを10秒長押し → 「きょうはやすむ」と正確に入力
- 二度寝ガード（活動観測ベース）: 起床証明に合格した後、監視ウィンドウ（デフォルト60分）に入る。スマホが「電源が入っているだけ」でなく「実際に操作されている」（ロック解除、画面ONかつロック解除中）ことが観測されるたびに無活動タイマーをリセットし、無活動が閾値（デフォルト15分）続いたら二度寝の疑いとして再鳴動、新しいセッションIDで再証明を要求する。ウィンドウを活動ありで乗り切ったら起床完了。Mac側の活動はみゅ側チェックで見るため、アプリはスマホ活動のみ観測する。設定: 有効/無効、監視ウィンドウ（30/60/90/120分）、無活動閾値（5/10/15/20/30分）、確認方式（「起きてる」ボタンで解除 / 厳格=再証明のみ）。端末内監視（フォアグラウンドサービス＋正確アラームのバックストップ）なのでオフライン・スリープ中でも効く
  - デフォルト値の根拠: 睡眠慣性（sleep inertia）の研究では、起床後の認知・運動性能低下は大多数で15〜30分、主たる影響は起床後15〜60分、実験室の性能指標は約30分でベースライン回復、主観的覚醒は最大2時間まで改善が続く、睡眠不足時は45〜70分以上。監視ウィンドウ60分は主影響範囲の上限、無活動閾値15分はその入口に置いた。出典: Hilditch & McHill 2019, Nature and Science of Sleep（レビュー）/ CDC NIOSH
- 遠隔停止: みゅが Expo Push の data に停止コード（HMAC署名済み）を含めて送ると、アプリがローカル検証して止まる。deep link `myualarm://stop?session=...&code=...` のタップ1回経路も併設。pushが届かなければ鳴り続ける（fail-safe）ため、ID表示＋手入力はフォールバックとして残る
- リモートセット: deep link `myualarm://set?hour=8&minute=0&fade=30` で、みゅがアラーム時刻と設定をセットできる（パラメータ: hour/minute必須、fade/vibe/pattern/earphone/guard/window/inactive/confirm任意、妥当性検証付き）。注意: deep linkは他アプリからも送れるため、任意のアプリがアラームをセットできる点は仕様として受け入れる

対象: Xiaomi 13T（HyperOS、Android 14/15想定）、minSdk 26。

## 構成

ツールチェーンは [KOERU](https://github.com/uta-lab/koeru) を参考にしている（bun + vite-plus + Oxc）。KOERU自体はRust+TauriでUIがこの構成であり、Expoではない点に注意。

| 役割                                  | 担当                                                                                                        |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| パッケージマネージャ / スクリプト実行 | bun（`packageManager: bun@1.4.4`）                                                                          |
| Webプレビュー / check / test          | Vite（vite-plus の `vp dev` / `vp check` / `vp test`、`vite` は `@voidzero-dev/vite-plus-core` にoverride） |
| lint / format                         | Oxc（oxlint / oxfmt、`vp check` にも含まれる）                                                              |
| 設定UI                                | React Native + TypeScript（`App.tsx`、`src/alarmSettings.ts`）                                              |
| アラーム本体                          | Expo Modules API のカスタムネイティブモジュール（Kotlin、`modules/myu-alarm/`）                             |
| 権限・コンポーネント注入              | config plugin（`plugins/withMyuAlarm.js`）                                                                  |
| ネイティブJSバンドル                  | **Metro**（下記）                                                                                           |

### Metro と Vite の役割分担（正直な話）

Expoのネイティブ（Android/iOS）バンドルはMetroが前提で、Viteでは置き換えられない。Vite（vite-plus）はWebプレビュー（`src/web/`、設定モデルの確認用）と、check/testのツールチェーンとして使う。アラームが鳴るのはネイティブモジュール側であり、Webプレビューから鳴ることはない。

また、正確なアラーム・全画面表示・フォアグラウンドサービス・バイブamplitude・音声出力先制御はExpo Goでは使えないため、**開発ビルド**（`expo run:android` またはEAS development build）が必須。鳴動画面（`RingActivity`）はJSバンドルが冷えていてもロック画面の上に出る必要があるため、React NativeではなくネイティブKotlinで実装している。

## 開発手順

```sh
bun install
bun run check       # vp check（lint / format / typecheck）
bun run typecheck   # tsc --noEmit
bun run lint        # oxlint
bun run test        # vp test（設定ロジックの単体テスト）
bun run dev         # vp dev（Webプレビュー）
```

### 開発ビルド（実機）

停止コードの秘密鍵はビルド時に環境変数で注入する。ローカルではリポジトリ直下の `STOP_SECRET.txt`（gitignore済み、コミット禁止）から読む。

```sh
MYU_ALARM_STOP_SECRET=$(cat STOP_SECRET.txt) bun run android
# = expo run:android（prebuild + Gradleビルド + 実機インストール）
```

EAS Buildを使う場合は、秘密鍵をEAS Secretsに登録する（リポジトリには置かない）。

```sh
eas secret:create --name MYU_ALARM_STOP_SECRET --value <secret>
bun run build:dev   # eas build --profile development --platform android
```

秘密鍵が空のままビルドすると、停止コード検証は常に失敗する（開くのではなく、鳴り続ける側に倒れる fail-safe）。緊急停止はその場合でも使える。

### 実機での権限設定

アプリの「権限チェック」を見ながら許可する: 通知 / 正確なアラーム / 全画面表示（Android 14+は要許可）/ バッテリー最適化除外。Xiaomiの場合は追加で、設定→アプリ→みゅアラーム→自動起動ON、バッテリー「制限なし」、最近のアプリ画面でロック。就寝中は充電推奨（Doze回避）。

## 遠隔停止の初回セットアップ

1. アプリを開き、「みゅとの接続」に表示される Expo Push Token をみゅに渡す
2. みゅ側は `push-token.txt`（gitignore済み）に保存する
3. 鳴動中、ユーザーがベッド外写真＋セッションIDをみゅに送る
4. みゅが合格と判定したら `python3 tools/send-stop-push.py <セッションID>` で停止pushを送る
5. アプリがコードを検証して停止し、二度寝ガード監視に入る

注意: Android の Expo Push 配信には FCM 資格情報の EAS 設定が必要な場合がある。届かない場合は deep link `myualarm://stop?session=...&code=...` をみゅが送り、タップで止める経路を使う。

## 停止コード運用

1. アラームが鳴ると鳴動画面と設定画面にセッションID（6文字、例 `K7QX2M`）が表示される（鳴動画面に戻れなくても設定画面から停止できる）
2. ユーザーが起床写真＋セッションIDをみゅ（AI）に送る
3. みゅが合格と判定したら、下記アルゴリズムで停止コードを計算して返す

起床証明の判断基準: **ベッドから抜け出していること**。目が開いているだけ、ベッドの中での自撮りは不合格。立ち上がっている・部屋の明かりがついている・洗面所やキッチンなどベッドの外にいることが分かる写真を合格とする。 4. ユーザーがアプリに6桁コードを入力 → 停止。バックアップアラームも解除される 5. 不合格・無反応・通信断では止まらない（追撃バックアップが続く）

### コード導出アルゴリズム

- key = 秘密鍵文字列（`STOP_SECRET.txt` の中身、改行なし）のUTF-8バイト列
- message = セッションIDのUTF-8バイト列
- mac = HMAC-SHA256(key, message)
- n = macの先頭4バイトを符号なしビッグエンディアン整数として読む
- code = n mod 1,000,000 をゼロ埋め6桁

```python
import hashlib, hmac

secret = open("STOP_SECRET.txt").read().strip()
session_id = "K7QX2M"  # 鳴動画面の表示
mac = hmac.new(secret.encode(), session_id.encode(), hashlib.sha256).digest()
code = f"{int.from_bytes(mac[:4], 'big') % 1_000_000:06d}"
print(code)
```

注意: APKを解析すれば秘密鍵は抽出できる。これは暗号的な防御ではなく、「寝ぼけたまま簡単には止められない」ための摩擦である。秘密鍵と署名keystoreは絶対にコミットしない（`.gitignore` で除外済み）。

## ディレクトリ

```
App.tsx                     設定UI（React Native + TypeScript）
src/alarmSettings.ts        設定モデルと純粋ロジック（テスト対象）
src/web/                    Vite Webプレビュー
modules/myu-alarm/          Expoネイティブモジュール（Kotlin）
  android/.../jp/dino3616/myualarm/   アラーム本体（Service/Activity/Receiver/StopCode）
  android/.../expo/modules/myualarm/  Expo Modules APIブリッジ
plugins/withMyuAlarm.js     権限・コンポーネント注入config plugin
app.json / eas.json         Expo / EAS設定
vite.config.ts              vite-plus（Webプレビュー・check・test）
metro.config.js             Metro（ネイティブバンドル）
```
