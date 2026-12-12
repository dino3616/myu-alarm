# セキュリティ監査 2026-12-13

対象: `apps/server`（Cloudflare Workers + ローカルサーバー + CLI tools）、
`packages/shared`、`apps/mobile` の deep link / Kotlin ネイティブモジュール。
本番: https://myu-alarm.shio3616.workers.dev （healthz と未認証 401 のみ実地確認）。

前提: 公開サービスではなく個人利用。守るものは「第三者がアラームを
セット/削除/停止できないこと」「接続情報（トークン・STOP_SECRET）が
漏れないこと」「みゅの自律セット/遠隔停止が妨害されないこと」。
優先順位はこの前提で付けている（一般的な公開 API の基準より緩い箇所、
逆に個人利用でも効く箇所を区別する）。

## 使った Cloudflare 公式 Agent Skills

`cloudflare/skills` リポジトリ（公式）から以下を読み、チェックリストとして適用した。
ローカルの skill カタログには無かったためウェブ検索で発見し、clone して読んだ。

| スキル | 適用した項目 |
|---|---|
| `workers-best-practices`（+ references/runtime-patterns, configuration） | 秘密の直接文字列比較禁止（ハッシュして定数時間比較）、`Math.random` 不使用確認、無制限ボディのバッファリング禁止、モジュールレベル可変状態の点検、明示的エラーハンドリング（`passThroughOnException` 不使用）、秘密は Wrangler secret / `.env` は gitignore、手書き `Env` のドリフト指摘、observability 有効化の確認 |
| `durable-objects` | 単一 DO の妥当性（単一ユーザー＝調整単位として正当）、persist-first（保存してから waiter を起こす）、await を挟んだ read-modify-write の原子性、メモリのみの状態（waiters）の喪失時挙動、DO 自体に認可はなく Worker 側で守る点 |
| `wrangler` | wrangler 設定ファイルがリポジトリに無いことの指摘、秘密をコマンド引数/ソース/ログに出さない、ローカル秘密ファイルの gitignore |
| `cloudflare`（references/waf） | レート制限は WAF / Workers rate-limiting binding の担当範囲であること、workers.dev サブドメインではゾーン単位の WAF が使えないこと |

## 公開エンドポイント一覧（Workers）

| メソッド/パス | 認証 | 用途 |
|---|---|---|
| `GET /healthz` | なし | 死活確認（`{ok:true}` のみ） |
| `POST /commands/set` | admin | 署名済み set/delete/disable をキューへ |
| `GET /commands/set?since=&wait=` | device | ロングポーリング取得 |
| `POST /commands/set/ack` | device | 適用済みまでキュー削除 |
| `POST /sessions/:id/stop` | admin | 停止コード登録 |
| `GET /sessions/:id/command?wait=` | device | 停止コマンド取得 |
| `POST /sessions/:id/ack` | device | 停止適用の ack |
| その他 | device（不一致は 401、その後 404/405） | — |

未認証リクエストは DO に到達する前に Worker 入口で弾かれる（良い設計）。
CORS ヘッダは無く、ブラウザからのクロスオリジン読み取りはできない。

## 発見事項（優先順位順）

### P1. deep link で接続先サーバーと device トークンまで書き換えられる

`myualarm://set?...&server=https://evil.example&token=...` を他アプリの
Intent や、ブラウザ/チャットでタップしたリンクから送ると、確認なしに
接続先が差し替わる（`apps/mobile/src/deep-link.ts`, `app.tsx`）。
署名検証があるため攻撃者サーバーからアラームをセット/停止はできないが、
みゅのサーバーとの接続が切れる＝自律セットも遠隔停止も効かなくなる
（妨害としては十分）。同じリンクで guard 無効化・earphoneOnly 無効化
（スピーカー鳴動）・fade/vibe 変更などの設定パッチとアラーム追加も
無認証でできる。「任意のアプリがアラームをセットできる」点は README で
受容済みだが、接続先差し替えはその範囲を超える。

緩和策（互換性を壊すため提案のみ、未実施）:

1. 既に接続設定済みの状態で `server`/`token` を含むリンクを受けたら、
   適用前に確認ダイアログを出す（初回接続は従来通りワンタップ）。
2. 接続用パラメータは `myualarm://connect` に分離し、`set` からは外す。
3. 中期: deep link の set にも HMAC 署名 + ts + nonce を付け、アプリ側で
   検証する（リモートコマンドと同じ方式）。署名なし set は確認ダイアログ必須にする。
4. アラーム総数の上限（deep link 連打で無制限に増える。現状 `addAlarm` に上限なし）。

### P1. STOP_SECRET が APK 内（BuildConfig）に平文で埋め込まれている

`StopCode.kt` はビルド時注入された秘密で HMAC 検証する。APK を入手した
第三者は文字列抽出で秘密を取り出せ、set/delete/disable の署名偽造と、
セッション ID が分かれば停止コード生成ができる。個人利用で APK を
配布しなければ実害は小さいが、EAS ビルドのダウンロードリンク共有などは
「秘密の共有」と同義になる点に注意。ローテーションには再ビルド＋
再インストール＋tools 側更新が必要。

緩和策（提案のみ）: 非対称署名（Ed25519 等）に移行し、アプリには公開鍵
だけを埋め込む。署名鍵は VM 側だけに置く。停止も「`stop:<session>` への
署名」検証に変えれば、6 桁コードは手入力フォールバック専用にできる。
これはプロトコル変更なので別途設計が要る。

### P2. レート制限が無く、無料枠クォータ枯渇で妨害できる

トークンは 48 hex（192 bit）で総当たりは不可能。問題は別で、
`/healthz` と 401 応答も Workers リクエストとして数えられるため、
無認証の洪水で無料枠（10 万 req/日）を枯渇させると、その日は
自律セット/遠隔停止が使えなくなる（アラーム自体は鳴り続ける側に
倒れるので fail-safe ではある）。`workers.dev` サブドメインには
ゾーン単位の WAF レート制限を付けられない。

今回入れたのは同一 isolate 内の認証失敗スロットル（60 回/分/IP で 429）
のみで、クォータ枯渇そのものは防げない。恒久対策（提案）:
Workers rate-limiting binding を wrangler 設定に追加する、または
カスタムドメインを付けて WAF レート制限ルールを置く。

### P2. device トークン漏洩時の影響範囲

device トークンがあると、キュー内コマンドの読み取り・ack による削除
（セット妨害）、セッション ID が分かれば停止コードの取得ができる。
保管場所: アプリの SharedPreferences（平文、`MODE_PRIVATE`）、
接続用 deep link（チャット履歴等に残りうる）、リポジトリ直下の
`connect-widget.html`（gitignore 済みだが権限 664 でトークンを含む）、
`apps/server/connect-link.txt`（600）。Android の自動バックアップ
（`allowBackup`）が有効だと SharedPreferences がバックアップ対象に
なりうる（生成マニフェスト未確認）。

提案: `connect-widget.html` は削除するか 600 にする。接続リンクを
共有した覚えがあれば device トークンをローテーションする
（Worker secret と `.env` と再接続）。中期的に Keystore 連携の
暗号化ストレージへ。

### P2. admin トークン漏洩時の影響範囲

署名は偽造できないのでセット/停止そのものはできない。ただし
キューを 50 件の無効コマンドで埋めて正規コマンドを押し出す妨害、
無効コマンドがアプリに ack されて `lastSetNonce` が進むこと、
セッション ID を知っていれば停止コードの総当たり投稿
（アプリ側の指数バックオフで実質は強く減速される）が可能。
admin トークンは VM の `.env`（600）と Worker secret のみ。

### P3. リプレイ耐性は「±10 分 + 直前 nonce のみ」

set/delete/disable は ts 鮮度 ±10 分と `nonce == lastSetNonce` の
チェックのみ。直前以外のコマンドを鮮度内に再送されると再適用されうる。
再送には admin トークンかサーバー侵害が前提で、set は同時刻更新で
冪等に近く、delete/disable も冪等。個人利用では受容範囲と判断。
厳密化するなら適用済み nonce の履歴（直近 N 件）をアプリに持たせる。

停止コードはセッション単位で、ack 後もサーバーに残り続けていた
（無期限に再取得可能）。→ 今回、ack で削除 + 24 時間 TTL に修正。

### P3. wrangler 設定がリポジトリに無く、デプロイが再現不能

compatibility_date、DO マイグレーション、observability、secret の
登録状態がコードから監査できない。デプロイは API への直接 PUT。
手書き `Env` インターフェースも設定とドリフトしうる
（workers-best-practices の指摘項目）。

提案: `wrangler.jsonc` をリポジトリに置き（秘密は含めない）、
`observability.enabled`（+ traces）を有効化、rate-limiting binding
追加、`wrangler types` で型生成に切り替える。既存 DO クラスへの
マイグレーション整合を確認してから移行すること。

### P3. その他

- 停止コード手入力に試行回数制限なし（物理アクセス前提、緊急停止も
  あるので実害小）。`StopCode.verify` は `==` 比較で定数時間でないが、
  ローカル手入力ではタイミング攻撃は成立しない。気になるなら
  `verifyPayload` と同じ XOR ループに寄せる（モバイル変更のため未実施）。
- セッション ID は 31 文字アルファベット 6 桁（約 30 bit）、停止コード
  6 桁（約 20 bit）。上記の減速と組み合わせて個人利用では十分。
- Expo Push 経由の停止（`tools/send-stop-push.ts`）は停止コードを
  Expo/FCM 経由で送り、push トークンを `--token` 引数でも受ける
  （`ps` に見える）。レガシー経路なので、使わないなら削除を推奨。
- ログ: サーバー側にトークン/秘密を出すログは無かった。今回の 500
  ハンドラもパスとエラーメッセージのみ。アプリ側に `Log.` 出力なし。
- エラーレスポンスは汎用文言のみで内部情報を返さない（修正前から）。
  Worker に try/catch が無く例外時は Cloudflare のエラーページに
  なっていた点は今回汎用 500 JSON に統一。

## 秘密情報のコミット混入スキャン

- git 全履歴（13 コミット）のファイル名と差分を走査。秘密ファイル
  （`.env`、`STOP_SECRET.txt`、`connect-link.txt`、`release.keystore`、
  `.keystore_pass`、`state.json`、`connect-widget.html`）は一度も
  追跡されておらず、全て gitignore 対象。
- 現在の実値（admin/device トークン、STOP_SECRET、接続リンク内トークン）が
  履歴・追跡ファイルに含まれないことを値そのものを出さずに照合済み。
- トークン強度: admin/device とも 48 hex（192 bit）、STOP_SECRET は
  64 hex（256 bit）。`Math.random` のセキュリティ用途なし
  （nonce は `crypto.randomBytes`、セッション ID は `SecureRandom`）。
- ローカルファイル権限: `.env` / `STOP_SECRET.txt` / `connect-link.txt` /
  `.keystore_pass` は 600。`release.keystore` と `connect-widget.html` は
  664（上記 P2 参照）。

## 依存パッケージ

`bun audit` はレジストリへの POST がプロキシで 403 となり実行できなかった。
サーバーのランタイム依存は `@myu-alarm/shared`（ワークスペース内）のみで、
第三者コードは Worker に含まれない。devDependencies は typescript /
oxlint / @cloudflare/workers-types / @types/bun。モバイル側は Expo 系
15 依存があり、脆弱性スキャンは未実施（次回ネットワーク条件が良いときに）。

## 今回実施した修正（互換性維持、要 Worker 再デプロイ）

1. 入力バリデーション強化（worker / local 共通 `sanitizeSetCommand`）:
   hour/minute 範囲、nonce 形式、ts 整数、sig は 64 桁 hex、type は
   set/delete/disable のみ、任意フィールドの範囲チェック。未知フィールドは
   保存・転送せず落とす（従来は admin 送信内容をそのまま DO に保存し
   アプリへ転送していた＝ストレージ肥大と未署名フィールド混入の余地）。
2. リクエストボディ上限 16KB（超過は 413）。従来は無制限バッファリング。
3. 停止コマンドの 24 時間 TTL と ack 時削除。期限切れセッションの掃除。
4. トークン比較をハッシュ後定数時間比較に（長さのタイミング漏洩解消）。
5. `Cache-Control: no-store` + `X-Content-Type-Options: nosniff` を全応答に。
6. Worker 入口に try/catch、汎用 500 + 構造化エラーログ。
7. DO の read-modify-write を直列化（同時 POST でコマンドが消える競合の修正。
   セキュリティというより信頼性だが、妨害耐性にも効く）。
8. 同一 nonce の再 POST を冪等化（キュー意味論の破壊防止）。
9. ロングポーリング waiter 数の上限（キーあたり 16）。
10. 認証失敗の簡易スロットル（60 回/分/IP、429）。
11. `/healthz` は GET/HEAD のみ。`wait` の NaN、`since` 長さのガード。
12. CLI tools: 平文 http の非 localhost `PUBLIC_URL` へ admin トークンを
    送らない。`start.sh`: cloudflared トークンを argv から環境変数へ。

テスト: `apps/server` で `bun test src`（8 件、バリデーション/重複 nonce/
同時 POST/413/TTL/ack 削除を追加）、typecheck、oxlint 通過。
ローカルサーバーも実起動してスモーク確認済み。

**2026-12-13 05:36 JST、本番 Worker へ再デプロイ済み**（TS化した
`apps/server/src/worker.ts` のビルド成果物、bindings/secrets は保持）。
デプロイ後に healthz 200、未認証 401、正規ツールからの set 送信成功を確認。
アプリ側の互換性は維持される（正規ツールが送る形式は全て通る）。

## 提案に留めたもの（互換性変更・要判断）

- deep link の接続先差し替え対策（確認ダイアログ / connect 分離 / 署名化）と
  アラーム総数上限（P1）
- STOP_SECRET の非対称署名化（P1）
- Workers rate-limiting binding またはカスタムドメイン + WAF（P2）
- device トークンの暗号化保管、`connect-widget.html` の扱い（P2）
- `wrangler.jsonc` のリポジトリ化と observability 有効化（P3）
- レガシー Expo Push 停止経路の削除（P3）

## 追記: 提案の実施（2026-12-13、互換性破壊を許可）

上記「提案に留めたもの」は docs/adr-0002-command-signing.md の通り実施済み:
deep link 分離＋確認＋アラーム上限、ECDSA 非対称署名化（手入力コード廃止）、
Workers rate-limiting binding、device トークンの Keystore 暗号化保管と
ローテーション、connect-widget.html 削除、wrangler.jsonc リポジトリ化
（observability 有効）、レガシー Expo Push 経路削除、nonce 履歴32件、
allowBackup=false。残課題はカスタムドメイン＋WAF と依存スキャンのみ。
