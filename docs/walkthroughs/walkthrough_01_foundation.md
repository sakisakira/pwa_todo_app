# Phase 1 実装報告書: プロジェクト基盤・設計骨子・テスト環境整備

- 作成日時: 2026-11-28 11:15
- 関連計画: `docs/plans/plan_01_foundation.md`（ロードマップ: `docs/plans/plan_00_overall_phases.md` Phase 1）
- 関連レビュー履歴: `docs/review_histories/review_01_html_directory_structure.md`

---

## 1. 変更の意図と要点

- **コピー運用に対応した `html/` 自己完結構成**:
  - 配信対象ファイル（`index.html`, `manifest.webmanifest`, `sw.js`, `icons/`, `css/`, `js/`）をすべて `html/` 配下へ集約し、内部参照を `./` 始まりの相対パスで統一した。
  - 専用リポジトリや既存 GitHub Pages の任意サブディレクトリへ `html/` の中身をコピーするだけで動作する構造になっている。
- **厳格な CSP と外部依存ゼロ**:
  - `html/index.html` に仕様書 6.2 節準拠の `Content-Security-Policy` `<meta>` を設定し、インラインスクリプト／スタイルおよび外部 CDN 参照を排除した。
  - `package.json` は `"type": "module"` と `node --test` スクリプトのみとし、外部 npm パッケージを一切追加していない。
- **レスポンシブなアプリシェル骨格**:
  - PC の 2 ペイン表示とモバイルのドロワー切替（`html/css/app.css` + `html/js/main.js` の `initSidebarDrawer`）を備え、次フェーズ以降の UI 組み込み先となる領域（ヘッダー・ステータスバッジ・警告バナー・サイドバー・メイン・トースト領域）を配置した。
  - `html/js/main.js` はブラウザ外（Node.js テスト環境）でも副作用なくインポートできるよう `typeof document !== "undefined"` でガードした。

---

## 2. 作成ファイル一覧

- `.gitignore`: `tmp/`、OS・エディタ一時ファイルの除外設定
- `package.json`: ESM 設定（`"type": "module"`）とテスト実行スクリプト（`node --test`）
- `html/index.html`: 厳格な CSP・PWA メタタグ・アプリシェル HTML 骨格
- `html/manifest.webmanifest`: 相対パス構成の最小 PWA マニフェスト
- `html/icons/icon.svg`: 初期 SVG アプリアイコン
- `html/sw.js`: Service Worker の最小ライフサイクル骨格（キャッシュ戦略は Phase 10 で実装）
- `html/css/reset.css`: 最小リセットとデザイン用 CSS カスタムプロパティ
- `html/css/app.css`: PC / モバイル対応のアプリシェルレイアウト
- `html/js/main.js`: エントリーポイント（バージョン定数、モバイルドロワー開閉、Service Worker 登録準備）
- `tests/smoke.test.js`: ESM 読み込み、CSP・外部 CDN 非参照・相対パス、`manifest.webmanifest` のスモークテスト

---

## 3. 検証結果

- コマンド: `npm test`（`node --test`、Node.js `v24.13.0`）
  - 結果: **3 passed / 0 failed**
    - `main.js exports a valid semantic version string via ESM`
    - `index.html declares strict CSP without external CDN dependencies`
    - `manifest.webmanifest is valid JSON using relative paths`
- コマンド: `git status --short`
  - 計画通りのファイルのみ作成されており、一時ファイルの混入なし。

---

## 4. 次のステップ

- Phase 2（コアロジック層: `groups.json` パース／検証／整形、Markdown ラウンドトリップ、繰り返し日付計算、競合マージロジックおよび単体テスト）の実装計画（`docs/plans/plan_02_core_domain.md`）を作成する。
