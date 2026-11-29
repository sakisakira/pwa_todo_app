# Phase 6 実装計画: GitHub ストレージクライアント・設定画面・初回セットアップ

- 作成日時: 2026-11-28 23:24
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 6）
- 対象仕様書: `docs/spec_v_2_4.md`（2, 6.2, 6.3 コミット規約, 6.5）
- 関連レビュー履歴: `docs/review_histories/review_06_commit_message_format.md`
- 想定実装報告先: `docs/walkthroughs/walkthrough_06_github_setup.md`

---

## 1. 目的

Private GitHub リポジトリと直接通信するための疎結合なストレージクライアント、端末ローカル（`localStorage`）の設定画面、PAT 有効期限の事前予告／`401` 通知、および空リポジトリ／未初期化リポジトリを安全に初期化する確認付きセットアップフローを実装する。

※双方向同期エンジン本体（Pull/Push ループ、自動トリガー、ポーリング）は Phase 7 で実装するため、Phase 6 では「接続・認証・初期セットアップの確立」に集中して変更量を抑える。

---

## 2. 設計方針

1. **疎結合なリモートストレージクライアント（`html/js/sync/githubClient.js`）**
   - GitHub REST API 呼び出しを 1 モジュールへ閉じ込め、`fetchFn` を注入（DI）可能にする。
   - これにより、外部ネットワークへ一切アクセスせずに `node --test` で `200 / 304 / 401 / 404 / 409` やヘッダー・UTF-8/バイナリ Base64 変換を網羅テストできる。
2. **UTF-8・バイナリ安全な Base64 変換**
   - `btoa` / `atob` は日本語文字列で失敗し、大きな画像配列のスプレッドはスタック溢れの恐れがあるため、`TextEncoder` / `TextDecoder` とチャンク処理による安全な Base64 変換ヘルパーを実装する。
3. **誤爆防止の初期セットアップ（仕様書 6.5 節）**
   - 空リポジトリ（`409` / `404`）や `groups.json` 不在リポジトリを検知しても自動書き込みは行わず、必ず確認ダイアログでユーザーの承認を得てから `tasks/0001_inbox.md` → `groups.json` の順に **直列 `await`** で生成する。
   - コミットメッセージは決定済みの規約（案 B: `init: create tasks/0001_inbox.md (インボックス)` / `init: create groups.json`）を使用する。
4. **PAT の最小保存と期限管理（仕様書 6.2 節）**
   - `localStorage` のみに保存し、通信先は CSP で許可された `https://api.github.com` のみ。
   - PAT 有効期限日の **7 日前から** 上部バナーで更新予告を表示し、`401 Unauthorized` 時は期限切れ通知を表示する（ローカル編集は継続可能）。
5. **バナー領域の整理**
   - Phase 3 で導入した Markdown パース警告バナーと、Phase 6 の PAT 期限予告・`401` 認証通知が上書きし合わないよう、種別キーごとに複数バナーを並べて表示できる軽量バナー管理へ整理する。

---

## 3. 作成・更新ファイル一覧

### 新規作成（5 ファイル）

| ファイルパス | 役割 |
|---|---|
| `html/js/storage/settings.js` | `localStorage` での GitHub 設定保存・読込・検証、PAT 有効期限 7 日前／期限切れ判定 |
| `html/js/sync/githubClient.js` | 疎結合 GitHub REST API クライアント（`checkRepository`, `getTree`, `getFileText`, `getFileBytes`, `putFileText`, `putFileBytes`, `deleteFile`）、UTF-8/バイナリ Base64 変換、`RemoteStorageError` |
| `html/js/sync/bootstrap.js` | 未初期化リポジトリ検知（`inspectRepositoryState`）と確認後の直列初期ファイル生成（`initializeRemoteRepository`） |
| `html/js/ui/settingsModal.js` | 設定 `<dialog>`（Owner / Repo / Branch / PAT / 有効期限日）、接続確認、未初期化確認 `<dialog>` の制御 |
| `tests/githubSyncSetup.test.js` | 設定保存・検証・PAT 期限判定、Base64 往復、モック `fetch` による GitHub API・未初期化検知・直列初期化の単体テスト |

### 更新（5 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/index.html` | `#settings-btn` の `disabled` 解除、設定 `<dialog>` と未初期化リポジトリ確認 `<dialog>` を追加 |
| `html/css/app.css` | 設定フォーム、PAT 表示切替行、接続結果表示枠、種別別（警告／エラー）バナー行のスタイルを追加 |
| `html/js/storage/todoStore.js` | 初期セットアップ完了後の SHA 付きデータ反映メソッド `applyBootstrappedRepository()` を追加 |
| `html/js/ui/taskList.js` | パース警告バナー描画を `main.js` 側の共通バナーマネージャ経由へ切り替え（他バナーとの競合防止） |
| `html/js/main.js` | 共通バナーマネージャ、起動時の PAT 期限予告チェック、`settingsModal` 結線、`APP_VERSION = "0.6.0"` 更新 |

---

## 4. モジュール別詳細仕様

### 4.1 `html/js/storage/settings.js`
- 保存キー: `"wpa-todo-app:github-settings"`
- データ形式:
  ```js
  {
    owner: "",
    repo: "",
    branch: "main",
    pat: "",
    patExpiresAt: "" // YYYY-MM-DD (optional)
  }
  ```
- `validateGitHubSettings(settings)`: `owner` / `repo` / `branch` / `pat` の必須・文字チェック、`patExpiresAt` が非空なら `isValidDateString()` 検証。
- `getPatExpiryNotice(patExpiresAt, todayDate)`:
  - `daysRemaining <= 0` → `{ level: "error", daysRemaining, message: "PAT の有効期限が切れています（または本日までです）。PC で再発行し設定を更新してください。" }`
  - `1 <= daysRemaining <= 7` → `{ level: "warning", daysRemaining, message: "PAT の有効期限が近づいています（残り N 日）" }`
  - それ以外／未設定 → `null`

### 4.2 `html/js/sync/githubClient.js`
- すべてのリクエストに `Accept: application/vnd.github+json`、`X-GitHub-Api-Version: 2022-11-28`、`Authorization: Bearer ${pat}` を付与。
- エラー分類 (`RemoteStorageError.code`):
  - `401` → `"unauthorized"`
  - `404` → `"not_found"`
  - `409`（空リポジトリメッセージ含む）→ `"empty_repo"`、その他 `409` → `"conflict"`
  - `fetch` 例外 → `"network"`
  - その他非 2xx → `"api_error"`
- `getTree(etag)`: `etag` 指定時に `If-None-Match` ヘッダーを付与し、`304` 時は `{ status: "not_modified", etag }` を返す（Phase 7 の省エネポーリングでそのまま使用）。

### 4.3 `html/js/sync/bootstrap.js`
- `inspectRepositoryState(client)`:
  1. `client.checkRepository()` で権限・リポジトリ実在確認。
  2. `client.getTree()` を呼び出し：
     - `empty_or_missing_branch` → `{ state: "uninitialized", reason: "empty_repository", repoInfo }`
     - ツリー内に `groups.json` が無い → `{ state: "uninitialized", reason: "missing_groups_json", repoInfo }`
     - `groups.json` が存在する → `{ state: "initialized", repoInfo, tree }`
- `initializeRemoteRepository(client)`:
  1. `await client.putFileText("tasks/0001_inbox.md", "# インボックス\n\n", { message: "init: create tasks/0001_inbox.md (インボックス)" })`
  2. `await client.putFileText("groups.json", serializeGroupsJson(initialGroups), { message: "init: create groups.json" })`
  3. 取得した `inboxSha`, `groupsSha`, `groupsData`, `inboxMarkdown` を返す（`archive/`・`assets/` は `.gitkeep` を作らない、仕様書 6.5 節準拠）。

---

## 5. 検証方法

1. **自動テスト（`npm test`）**:
   - `tests/githubSyncSetup.test.js` で以下をモック検証する：
     - `localStorage` 保存・読込・クリア・入力バリデーション
     - PAT 有効期限の 8 日前（通知なし）、7 日前・1 日前（予告）、当日・過去日（期限切れエラー）
     - 日本語 UTF-8 テキストおよびバイナリ（JPEG 模擬バイト列）の Base64 往復一致
     - GitHub API モックでの `200 / 304 (If-None-Match) / 401 (unauthorized) / 409 (empty_repo)` 処理
     - 空リポジトリおよび `README.md` のみリポジトリの未初期化検知
     - `initializeRemoteRepository()` が必ず直列で `tasks/0001_inbox.md` → `groups.json` の順に呼び出し、案 B のコミットメッセージを送信すること
     - `todoStore.applyBootstrappedRepository()` で取得 SHA が保存され `dirty: false` になること
2. **ブラウザ実画面確認**:
   - ヘッダーの `⚙` ボタンから設定画面が開閉でき、保存した設定がリロード後も保持されること。
   - PAT 有効期限に 3 日後の日付を入れると画面上部に「残り 3 日」予告バナーが出ること。
   - （テスト用 Private リポジトリがあれば）接続確認 → 未初期化確認ダイアログ → 初期ファイル生成まで実通信で確認可能。

---

## 6. 完了条件

- 新規 5 ファイル・更新 5 ファイルが計画通りに実装され、`npm test` が全件パスすること。
- 外部依存ゼロ・CSP 違反ゼロ（通信先 `https://api.github.com` のみ）・`innerHTML` 不使用が維持されていること。
- 実装結果を `docs/walkthroughs/walkthrough_06_github_setup.md` に記録すること。
