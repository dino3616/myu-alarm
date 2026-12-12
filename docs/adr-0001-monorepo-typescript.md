# ADR 0001: モノレポ化・全面TypeScript化・命名整理

日付: 2026-12-13

## 現状監査（実施前）

### JSファイル一覧（リポジトリ内、node_modules除く）
- `babel.config.js` — Expo/Metroのトランスパイル設定（babel-preset-expo + nativewind/babel）
- `metro.config.js` — Metroバンドラ設定（NativeWind統合）
- `tailwind.config.js` — Tailwind/NativeWindのテーマ・content設定
- `plugins/withMyuAlarm.js` — Expo config plugin（Androidマニフェスト注入）
- `server/server.mjs` — ローカル用コマンドサーバー（Node stdlib）
- `server/worker.mjs` — Cloudflare Workers本番サーバー（Durable Objects）
- その他はTypeScript（App.tsx、src/*.ts、components/ui.tsx、modules/myu-alarm/*.ts）、
  Kotlin（ネイティブモジュール）、Python（tools/send-*.py、みゅ側CLI）

### Tailwind / shadcn使用状況
- NativeWind v4 + Tailwind CSS v3。`global.css`に@tailwindディレクティブ、
  `tailwind.config.js`にカラートークン（ink/surface/line/myu/ring/guard/done/muted）。
- App.tsxはclassNameユーティリティ中心でStyleSheet不使用。ただし任意値
  （`bg-[#222222]`、`text-[15px]`等）が散在し、トークン化が不完全。
- `components/ui.tsx`にCard/Button/Chip/Note等のshadcn「風」境界はあるが、
  単一ファイル・手書きバリアント分岐（tailwind-variants未使用）・cn()なしで、
  shadcnの構造（components/ui/<name>.tsx、variants、cn）にはなっていない。

### Babel依存の理由
Expoのネイティブ（Android/iOS）バンドルはMetroが担い、Metroのトランスフォーマは
Babel（babel-preset-expo）である。React NativeのJSX/TS変換、NativeWindの
className変換（jsxImportSource + nativewind/babel）、Reanimated/Workletsの
ワークレット変換はすべてBabelプラグインとして実装されている。
ViteはWebターゲット用バンドラであり、Metroの代替にはならない
（Expo公式: WebはMetro/Vite選択可、ネイティブはMetro固定）。
このリポジトリでは既にvite-plusをWebプレビュー・テスト・checkに使い、
ネイティブはMetro、という分担になっている。サーバー（Workers/Node）は
Babel不要で、Vite/bunでビルド・実行できる。

結論: Babelは「設定ファイルの言語」ではなく「Metroのパイプライン」として必須。
ただしbabel.config自体はTypeScript化できるか検証する（下記）。

## 決定

### 構成（Turborepo + bun workspaces）
```
apps/
  mobile/   Expoアプリ（旧ルート直下。app.json/eas.json/modules/plugins含む）
  server/   Cloudflare Workers + ローカルサーバー + みゅ側CLI（tools）
packages/
  shared/   アプリとサーバーで共有する型・定数（コマンドプロトコル等）
docs/       設計ドキュメント・ADR
```
- ルートpackage.jsonはworkspaces + turboスクリプトのみ。
- EASビルドはapps/mobileをプロジェクトルートとして実行する
  （eas.jsonの場所がプロジェクトルート。Metroはmonorepo対応設定を入れる）。

代替案と棄却理由:
- 単一パッケージのままフォルダだけ整理: サーバー/アプリの依存境界が曖昧なまま。
  Turborepo導入指示にも合わない。
- pnpm workspaces: 既存ツールチェーンがbun（packageManager固定・EASもbun指定）。
  乗り換えコストに見合わない。bun workspaces + turboで足りる。

### TypeScript化
- server/*.mjs → apps/server/src/*.ts（Workerは型付き、ビルドしてデプロイ）
- tools/*.py → apps/server/tools/*.ts（bunで実行。HMAC計算はWeb Crypto/node:crypto）
- plugins/withMyuAlarm.js → apps/mobile/plugins/with-myu-alarm.ts
  Expo config pluginは実行時にrequireされるため、TSのままでは読めない場合は
  ビルド時生成（dist、gitignore）+ eas-build-post-installフックで生成する。
  生成物JSはリポジトリに置かない。
- tailwind.config.js → tailwind.config.ts（Tailwind v3はjiti経由でTS設定可）
- babel.config.js / metro.config.js: TS化可否を実機ビルドで検証し、
  可能なら.ts、不可なら「Metro/Babelのローダ制約」として理由を明記して残す。

### shadcn / tailwind-variants
- react-native-reusables（shadcnのRN移植）の採用は見送る。
  理由: @rn-primitives群など依存が大きく、Reanimated/NativeWindの
  バージョン固定（4.1.7/worklets 0.5.1）と衝突リスクがある割に、
  このアプリのUI部品はButton/Card/Chip/Input/Switch程度で小さい。
- 代わりにshadcnの構造・作法を自前で踏襲する:
  `components/ui/{button,card,chip,note,section-title}.tsx`、
  バリアントはtailwind-variants（tv）で定義、クラス結合はcn()
  （clsx + tailwind-merge、NativeWind互換のtwMerge設定）。
  トークンはtailwind.config.tsに集約し、任意値カラーを排除する。

### ケバブケース
- src/alarmSettings.ts → src/alarm-settings.ts、deepLink.ts → deep-link.ts 等。
- App.tsx → app.tsx（Expo必須名ではない。index.tsからimportするだけ）。
- 例外: Kotlinファイル（言語慣習でPascalCase必須級）、
  AndroidManifest.xml等のプラットフォーム必須名、README.md等の慣習名。

### 互換性
- アプリpackage名 jp.dino3616.myualarm、scheme myualarm、
  接続情報の保存形式（SharedPreferencesキー）は変更しない。
- Workers API（パス・認証・HMAC署名形式）は変更しない。
  TS化したWorkerを再デプロイする場合はhealthzとコマンド往復で検証する。
