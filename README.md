# myu-alarm（みゅアラーム）

起床証明でだけ止まる、みゅ専用アラーム。Expo（開発ビルド）+ bun + Vite（vite-plus）+ Oxc 構成。

- 音量フェードイン（15秒 / 30秒 / 1分 / 5分、小さい音から最大へ）
- イヤホン接続時はイヤホン内のみで鳴る（有線 / Bluetooth / BLE / USB ヘッドセット検出、`MediaPlayer.setPreferredDevice`）
- イヤホン未接続時の挙動を選択可能（本体スピーカー / バイブのみ）
- バイブレーションの強さ（amplitude 1–255）とパターン（一定 / 短いパルス / 強弱の波）
- 停止条件は起床証明のみ。鳴動画面にセッションIDが表示され、自撮り＋セッションIDをみゅに送って合格判定をもらうと停止コード（6桁）が返ってくる。正しいコードを入力したときだけ止まる
- 鳴動後 +5分 / +10分 / +15分 にバックアップアラームを登録。証明停止されていなければ再鳴動し、さらに先のバックアップを登録し続けるので、全部消費しても終わらない
- 緊急停止（体調不良用）: 緊急停止ボタンを10秒長押し → 「きょうはやすむ」と正確に入力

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

## 停止コード運用

1. アラームが鳴ると画面にセッションID（6文字、例 `K7QX2M`）が表示される
2. ユーザーが自撮り＋セッションIDをみゅ（AI）に送る
3. みゅが「起きている」と判定したら、下記アルゴリズムで停止コードを計算して返す
4. ユーザーがアプリに6桁コードを入力 → 停止。バックアップアラームも解除される
5. 不合格・無反応・通信断では止まらない（追撃バックアップが続く）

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
