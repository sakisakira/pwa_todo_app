# Phase 6 実装報告書: GitHub ストレージクライアント・設定画面・初回セットアップ

- 作成日時: 2026-11-28 23:39
- 最終更新日時: 2026-11-29 09:49（レビュー指摘に伴い `validateGitHubSettings()` の Owner / Repo / Branch / PAT 入力チェックを厳格化）
- 関連計画: `docs/plans/plan_06_github_setup.md`（ロードマップ: `docs/plans/plan_00_overall_phases.md` Phase 6）
- 対象仕様書: `docs/spec_v_2_4.md`（2, 6.2, 6.3, 6.5）
- 関連レビュー履歴:
  - `docs/review_histories/review_06_commit_message_format.md`
  - `docs/review_histories/review_09_github_settings_validation.md`

---

## 1. 変更の意図と要点

- **`localStorage` 設定管理と PAT 有効期限 7 日前予告 (`html/js/storage/settings.js`)**:
  - Owner / Repo / Branch / Fine-grained PAT / PAT 有効期限日を `localStorage` に保存し、入力バリデーション（空白・スラッシュ混入・不正日付検知）を実装。
  - `getPatExpiryNotice()` により、有効期限の 7 日前から警告バナー、当日・超過時はエラーバナーを表示できるようにした。
- **疎結合 GitHub REST API クライアント (`html/js/sync/githubClient.js`)**:
  - `fetchFn` を注入（DI）可能にし、ネットワークへ出ずに全 HTTP ステータス（`200 / 304 / 401 / 404 / 409`）を単体テストできる構造にした。
  - 日本語・絵文字 UTF-8 および大きな JPEG バイナリでも安全に扱えるチャンク式 Base64 変換（`bytesToBase64`, `base64ToBytes`, `utf8ToBase64`, `base64ToUtf8`）を実装。
  - `getTree(etag)` に `If-None-Match` と `cache: "no-store"` を組み込み、Phase 7 の `304 Not Modified` 最適化の基盤を整えた。
- **誤爆防止付き初期セットアップ (`html/js/sync/bootstrap.js`, `todoStore.js`)**:
  - `inspectRepositoryState()` で完全な空リポジトリ（`409` / `404`）や `groups.json` 不在リポジトリを検知し、必ず確認ダイアログを挟む。
  - 承認後の `initializeRemoteRepository()` では、必ず直列 `await` で `tasks/0001_inbox.md` → `groups.json` を作成（案 B コミットメッセージ規約に準拠）。
  - `todoStore.applyBootstrappedRepository()` では、接続前にローカルで既にタスクを作成していた場合もローカルデータを消さず、新しく生成されたリモート `SHA` を紐付けつつ `dirty: true` を保持する安全設計とした。
- **設定モーダル＆複数共存バナー (`settingsModal.js`, `main.js`, `taskList.js`, `index.html`, `app.css`)**:
  - ヘッダーの `⚙` ボタンを有効化し、PAT 表示切替・接続確認・設定クリア・未初期化確認ダイアログを実装。
  - `createBannerManager()` を導入し、Markdown パース警告・PAT 有効期限予告・`401` 認証エラーが互いに上書きせず共存表示されるように整理した。

---

## 2. 作成・更新ファイル一覧

### 新規作成（5 ファイル）
- `html/js/storage/settings.js`: `localStorage` 設定読み書き・入力検証・PAT 有効期限 7 日前判定
- `html/js/sync/githubClient.js`: 疎結合 GitHub REST API クライアント・Base64 変換・`RemoteStorageError`
- `html/js/sync/bootstrap.js`: 未初期化リポジトリ検知と確認後の直列 2 ファイル初期生成
- `html/js/ui/settingsModal.js`: 設定モーダルおよび未初期化リポジトリ確認ダイアログ制御
- `tests/githubSyncSetup.test.js`: 設定・PAT 期限・Base64・モック `fetch` API・未初期化検知・直列初期化の単体テスト（6 件）

### 更新（5 ファイル）
- `html/index.html`: `#settings-btn` 有効化、設定 `<dialog>`・初期セットアップ確認 `<dialog>` 追加
- `html/css/app.css`: 複数バナー行（警告／エラー）、設定モーダル、接続ステータス表示のスタイル追加
- `html/js/storage/todoStore.js`: `applyBootstrappedRepository()` を追加
- `html/js/ui/taskList.js`: パース警告バナーを共通バナーマネージャ連携へ更新
- `html/js/main.js`: `createBannerManager()`、起動時 PAT 期限チェック、`settingsModal` 結線、`APP_VERSION = "0.6.0"` 更新

---

## 3. 検証結果

- コマンド: `npm test`（`node --test`、Node.js `v24.13.0`）
  - 結果: **48 passed / 0 failed**（既存 42 件＋新規 6 件）
- コマンド: `git status --short`
  - 計画通りのファイルのみ変更・追加されており、一時ファイルの混入なし。

---

## 4. 次のステップ

- ユーザーの手元ブラウザでの設定画面・PAT 予告バナー・（任意でテスト用 Private リポジトリの）初期セットアップ動作確認。
- 問題なければ Phase 7（同期エンジン本体・排他制御・直列 Push・自動トリガー＆省エネポーリング・5 状態ステータス表示）の実装計画（`docs/plans/plan_07_sync_engine.md`）を作成する。
