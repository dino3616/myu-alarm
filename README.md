# myu-alarm（みゅアラーム）

起床証明でだけ止まる、みゅ専用アラーム。Turborepoモノレポ（apps/mobile = Expo、apps/server = Cloudflare Workers、packages/shared = 共有プロトコル）。bun + Vite（vite-plus）+ Oxc 構成。経緯は [docs/adr-0001-monorepo-typescript.md](docs/adr-0001-monorepo-typescript.md)。デザイン設計は [docs/design.md](docs/design.md)（UX 5段階モデル＋OOUI）。主経路は「写真を送る → みゅが判定 → みゅが遠隔停止」。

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
- 複数アラーム: アラームは複数持てる（各アラームが時刻・フェード・ガード設定・状態を持つ独立オブジェクト）。セットは「追加」が基本で既存を上書きしない。同一時刻に待機中があれば重複させず更新。鳴るのは常に1つで、鳴動中に他が到来したら鳴動待ち（証明直後に新セッションで鳴る）、監視中に他が到来したら監視を中断して鳴る。詳細は docs/design.md §9
- リモートセット: deep link `myualarm://set?hour=8&minute=0&fade=30` で、みゅがアラーム時刻と設定をセットできる（パラメータ: hour/minute必須、fade/vibe/pattern/earphone/guard/window/inactive/confirm任意、妥当性検証付き）。注意: deep linkは他アプリからも送れるため、任意のアプリがアラームをセットできる点は仕様として受け入れる

対象: Xiaomi 13T（HyperOS、Android 14/15想定）、minSdk 26。

## 構成

ツールチェーンは [KOERU](https://github.com/uta-lab/koeru) を参考にしている（bun + vite-plus + Oxc）。KOERU自体はRust+TauriでUIがこの構成であり、Expoではない点に注意。

| 役割                                  | 担当                                                                                                        |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| パッケージマネージャ / スクリプト実行 | bun（`packageManager: bun@1.4.4`）                                                                          |
| Webプレビュー / check / test          | Vite（vite-plus の `vp dev` / `vp check` / `vp test`、`vite` は `@voidzero-dev/vite-plus-core` にoverride） |
| lint / format                         | Oxc（oxlint / oxfmt、`vp check` にも含まれる）                                                              |
| 設定UI                                | React Native + TypeScript（`apps/mobile/app.tsx`、`apps/mobile/src/alarm-settings.ts`）                                              |
| アラーム本体                          | Expo Modules API のカスタムネイティブモジュール（Kotlin、`modules/myu-alarm/`）                             |
| 権限・コンポーネント注入              | config plugin（`apps/mobile/plugins/with-myu-alarm.ts`）                                                                  |
| ネイティブJSバンドル                  | **Metro**（下記）                                                                                           |

### Babel はなぜあるのか / Viteで置き換えられないのか

BabelはMetroのトランスフォーマそのもので、babel-preset-expo（JSX/TS変換）、
NativeWindのclassName変換、Reanimated/Workletsのワークレット変換が
すべてBabelプラグインとして実装されている。Expoネイティブのバンドルは
Metro固定であり、ViteはWebターゲット用なので置き換えはできない。
逆にサーバー（Workers/ローカル）とWebプレビューはBabel不要で、
bun/Viteでビルド・実行している。設定ファイル自体はTypeScript化済み
（babel.config.cts / metro.config.ts / tailwind.config.ts）。
config pluginもTS（plugins/with-myu-alarm.ts）で、Expoがrequire()で
読むため生成物JS（plugins/dist/、gitignore）をeas-build-post-installで作る。
リポジトリ内に手書きのJS（.js/.mjs/.cjs）は置かない。

UIはNativeWind（Tailwind CSS v3）+ shadcnの構造・作法
（components/ui/*.tsx、lib/utils.tsのcn()、バリアントはtailwind-variantsのtv）。
react-native-reusablesは依存の重さとバージョン固定との衝突リスクから不採用
（ADR参照）。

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
4. みゅが合格と判定したら `bun apps/server/tools/send-stop-push.ts <セッションID>` で停止pushを送る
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
apps/mobile/app.tsx                     設定UI（React Native + TypeScript）
apps/mobile/src/alarm-settings.ts        設定モデルと純粋ロジック（テスト対象）
src/web/                    Vite Webプレビュー
modules/myu-alarm/          Expoネイティブモジュール（Kotlin）
  android/.../jp/dino3616/myualarm/   アラーム本体（Service/Activity/Receiver/StopCode）
  android/.../expo/modules/myualarm/  Expo Modules APIブリッジ
apps/mobile/plugins/with-myu-alarm.ts     権限・コンポーネント注入config plugin
app.json / eas.json         Expo / EAS設定
vite.config.ts              vite-plus（Webプレビュー・check・test）
apps/mobile/metro.config.ts             Metro（ネイティブバンドル）
```

## 遠隔コマンド（Firebase不要・HTTPSロングポーリング）

みゅが自律してアラームをセット／停止するための経路。Expo Push / FCM は使わない。

- サーバー: `apps/server/src/local-server.ts`（Node標準ライブラリのみ、localhost:8787）
  - `POST /sessions/:id/stop`（管理トークン）: 署名付き停止コマンド登録
  - `GET /sessions/:id/command?wait=25`（デバイストークン）: 鳴動中ロングポーリング
  - `POST /commands/set`（管理トークン）: HMAC署名付きセットコマンド登録
  - `GET /commands/set?wait=25&since=<nonce>`（デバイストークン）: 常駐ポーリング
  - ack エンドポイントあり。コマンドはHMAC署名で検証されるため、URLが漏れても
    第三者はセットも停止もできない
- みゅ側: `apps/server/tools/send-stop.ts <session>` / `apps/server/tools/send-set.ts <hour> <minute>`（追加）/
  `apps/server/tools/send-delete.ts <hour> <minute> [--disable]`（削除/無効化）
- コマンドはサーバー側でキュー化される（単一スロットではない）。2:00と2:30を
  続けて送っても両方届き、アプリは適用後に即再ポーリングして消化する
- アプリ側: 鳴動中は AlarmService が停止コマンドをロングポーリング。
  常駐 ResidentService もセットコマンドを連続ロングポーリングする
  （25秒保持→即再ポーリング。みゅのセットは約1秒で適用される。
  ネットワーク断時は指数バックオフ 2秒→最大60秒。
  設定でOFF可能。常駐通知はAndroid必須のため控えめな文言）。
  アプリウィンドウを閉じても（タスクキル含む）セット済みアラームは
  正確アラーム＋フォアグラウンドサービスで鳴り、再起動後は BootReceiver が
  アラームと常駐を復旧する。強制停止（Force Stop）だけはOS仕様で復旧できない。
- Xiaomi対策: 自動起動を許可し、バッテリー最適化を除外すること
  （アプリ内「権限チェック」から設定を開ける）。

### 公開方法と現状（2026-12-13 デプロイ済み）

**公開URL: https://myu-alarm.shio3616.workers.dev**（Cloudflare Workers、
Worker名 `myu-alarm`）。実装は `apps/server/src/worker.ts`、状態保持は Durable
Objects（単一 `Mailbox` インスタンス）。KVは結果整合性で最大60秒遅れる
ため、鳴動中の停止コマンド配送には不向きで不採用。DOなら強整合かつ
ロングポーリングのwaiterをコマンド到着と同時に起こせる。無料枠で十分
（常駐・鳴動中とも25秒ロングポーリングの連続、約2.4リクエスト/分）。
`ADMIN_TOKEN` / `DEVICE_TOKEN` は Worker secret として登録済み
（ローカル `apps/server/.env` と同値）。`apps/server/tools/send-set.ts` /
`apps/server/tools/send-stop.ts` は `.env` の `PUBLIC_URL` を叩く。
注意: Cloudflareは一部のデフォルトライブラリUAを403（error 1010）で
弾くため、ツールとアプリ双方で明示的な User-Agent を送る。

接続用deep link（トークン含む）は `server/connect-link.txt`（chmod 600、
gitignore対象）に保存。タップすれば自律セット／遠隔停止が有効になる。

経緯: 当初はCloudflare Tunnelを試みたが、みゅのVMからは接続できない
ことを確認済み:

- VMの外向き通信はプロキシ経由のみ（直接接続は不可）
- cloudflared のエッジ接続はポート7844（QUIC/http2）で、プロキシは
  443以外のCONNECTを通さない（7844はタイムアウト）
- quick tunnel の要求も `tls: first record does not look like a TLS handshake`
  で失敗する（プロキシ認証を cloudflared が扱えず、平文応答をTLSと誤認）
- Tailscale はクライアント専用で Funnel/Serve 不可

ローカル版 `apps/server/src/local-server.ts`（localhost:8787）は開発・フォールバック用
に残す。Workers版の再デプロイは `apps/server/src/worker.ts` を
`PUT /accounts/:id/workers/scripts/myu-alarm`（multipart、metadataに
DOバインディング＋secret＋`new_sqlite_classes` マイグレーション）で
アップロードする。

### 実機検証手順

1. 新APKを上書きインストールし、権限チェックが全てOKか確認。
   接続設定（サーバーURL/トークン）と既存アラームは保存される
   （再接続リンクのタップは不要）。旧単一アラームは一覧に1件として移行される
2. アプリウィンドウを閉じる（最近のアプリからスワイプで消す）
3. みゅが `apps/server/tools/send-set.ts` で2分後と4分後の時刻を続けてセット
4. 数秒以内に両方ともアラーム一覧に現れ、順に鳴ることを確認
   （1つ目を証明停止すると、監視中でも2つ目が時刻に鳴る）
5. ベッド外写真を送り、みゅが `apps/server/tools/send-stop.ts <session>` で止める
6. `apps/server/tools/send-delete.ts <hour> <minute>` で待機中アラームが消えることを確認
7. 再起動後も常駐通知が戻り、セット済みアラームが全て鳴ることを確認
