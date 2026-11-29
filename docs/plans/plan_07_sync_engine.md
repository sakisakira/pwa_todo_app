# Phase 7 実装計画: 同期エンジン・排他制御・トリガー＆5状態ステータス

- 作成日時: 2026-11-29 12:08
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 7）
- 対象仕様書: `docs/spec_v_2_4.md`（6.1, 6.3, 6.4, 7.1, 7.2, 7.3）
- 関連レビュー履歴: `docs/review_histories/review_06_commit_message_format.md`
- 想定実装報告先: `docs/walkthroughs/walkthrough_07_sync_engine.md`

---

## 1. 目的

Local-First アーキテクチャの中核となる GitHub 双方向同期エンジンを実装する。単一ミューテックスによる排他制御、`ETag`（`304 Not Modified`）による省通信最適化、厳格な直列（Sequential）Push、イベント駆動自動同期・省エネポーリング、未キャッシュ画像のオンデマンド取得、およびヘッダーの 5 状態ステータス表示を完成させる。

※コンフリクト解決専用 UI（競合ブロックの「解決済み」ボタン・グループ赤バッジ）および `groups.json` 破損時の詳細復旧モーダル（GitHub 編集リンク・再同期ボタン）は Phase 8 で仕上げるが、**データ消失・破壊的上書きを防ぐマージおよび同期停止の安全装置自体は Phase 7 の同期エンジン本体に組み込む。**

---

## 2. 設計方針

1. **単一ミューテックス排他制御（`isSyncing` + `resyncRequested`）**
   - 同期処理は常に最大 1 本のみ実行する。
   - 同期実行中に新たなローカル編集が入った場合のみ `resyncRequested = true` を立て、現在の同期終了後に 1 回だけ追加実行する（手動リロード連打による重複起動は抑止）。
2. **無限同期ループの防止**
   - `todoStore` の状態変更のうち「ユーザーのローカル編集（`onLocalMutation`）」と「同期エンジンによるストレージ反映（`reloadFromStorage`）」を明確に分離し、Pull 結果の反映でデバウンス自動 Push が再発火しない構造にする。
3. **直列 Push と途中失敗への耐性（仕様書 6.3 節）**
   - `PUT /contents/...` および `DELETE /contents/...` は `Promise.all` を一切使わず、必ず **1 ファイルずつ `await` で直列実行**する。
   - 順序: **1. 未アップロード画像 → 2. タスク Pull & Push → 3. 削除グループ＆`groups.json` Push → 4. `archiveQueue` 年別追記 Push → 5. ローカル画像キャッシュ GC ＆メタデータ更新**。
   - 画像 1 枚・タスク 1 ファイル・アーカイブ 1 件が成功するごとに即座に IndexedDB を更新し、途中で通信断が起きても完了済み分を再送しない。
4. **`ETag` / `304 Not Modified` 最適化**
   - `Git Trees API` 呼び出しに保存済み `lastTreeETag` を `If-None-Match` で付与する。
   - `304` が返り、かつローカル未同期変更が 0 件なら即座に同期完了（API レートリミット消費ゼロ）。
   - ローカルに未同期変更がある状態で `304` が返った場合は、Push 対象の最新 `SHA` を確認するため `ETag` なしでツリーを取得してから直列 Push を実行する。
5. **非破壊フォールバックの事前組み込み**
   - `groups.json` に構文エラー／スキーマ不正があればローカルを上書きせず即座に同期を中断し、要対応（`attention`）状態へ遷移する。
   - タスクファイルの `SHA` 不一致時は `mergeConflictedMarkdown()` でローカル変更を末尾コンフリクトセクションへ残してマージし、データ消失を防ぐ。

---

## 3. 作成・更新ファイル一覧

### 新規作成（3 ファイル）

| ファイルパス | 役割 |
|---|---|
| `html/js/sync/syncEngine.js` | 排他制御付き双方向同期エンジン、直列 Push/Pull、オンデマンド画像取得、5 状態ステータス算出 |
| `html/js/sync/syncScheduler.js` | 起動時・手動・`visibilitychange`（30秒クールダウン）・`online`/`offline`・編集後 2.5 秒デバウンス・表示中 4 分ポーリング制御 |
| `tests/syncEngine.test.js` | 排他制御・`304` 最適化・直列 Push 順序とコミットメッセージ・アーカイブ追記・キャッシュ GC・競合マージ・`groups.json` 破損停止・オンデマンド画像取得・スケジューラの単体テスト |

### 更新（6 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/js/storage/todoStore.js` | 同期完了後のストレージ再読込 `reloadFromStorage()`、ユーザー編集通知 `onLocalMutation`、未キャッシュ画像保存 `cacheRemoteAsset()`、全グループのコンフリクト有無判定を追加 |
| `html/js/ui/taskList.js` | ローカルに `Blob` がない画像表示時にオンデマンド取得コールバックを呼び出し、取得後にサムネイル表示する処理を追加 |
| `html/js/ui/settingsModal.js` | 接続確認成功または初期化完了時に同期エンジンの即時同期コールバックを呼べるよう連携 |
| `html/index.html` | `#sync-reload-btn` の `disabled` 解除（設定有無に応じて JS 側で制御） |
| `html/css/app.css` | 同期中のリロードアイコン回転アニメーション、5 状態ステータスバッジの色分けスタイルを追加 |
| `html/js/main.js` | `syncEngine`・`syncScheduler` の生成と結線、5 状態ステータス表示＆タップ時情報表示、`APP_VERSION = "0.7.0"` 更新 |

---

## 4. 詳細仕様

### 4.1 同期フロー（`html/js/sync/syncEngine.js`）
- **コミットメッセージ（案 B 規約準拠）**:
  - 画像: `asset: upload assets/{filename}`
  - タスク新規／更新: `sync: create tasks/{id}.md ({グループ名})` / `sync: update tasks/{id}.md ({グループ名})`
  - タスク競合マージ: `conflict: merge tasks/{id}.md ({グループ名})`
  - 削除グループ: `sync: delete tasks/{id}.md`
  - `groups.json`: `sync: update groups.json`
  - アーカイブ追記: `archive: append {N} task(s) to archive/{id}_{year}.md ({グループ名})`
- **オンデマンド画像キャッシュ（`fetchRemoteAsset(filename)`）**:
  - 同一ファイル名の同時リクエストを `inFlightAssets` `Map` で 1 本に集約。
  - `client.getFileBytes("assets/" + filename)` で取得し、`Blob`（`image/jpeg`）を `uploaded: true` で IndexedDB `assets` ストアへ保存して返す。
- **同期メタデータ（`syncMeta("syncState")`）**:
  ```js
  {
    lastSyncedAt: "2026-11-29T12:10:00.000Z",
    lastTreeETag: 'W/"..."',
    lastError: null // { kind: "unauthorized" | "network" | "groups_json_invalid" | "uninitialized" | "api_error", message: string } | null
  }
  ```

### 4.2 同期トリガー＆省エネポーリング（`html/js/sync/syncScheduler.js`）
- `DEBOUNCE_MS = 2500`（ローカル編集後 2.5 秒で自動 Push）
- `VISIBILITY_COOLDOWN_MS = 30_000`（フォアグラウンド復帰時は前回同期から 30 秒未満ならスキップ）
- `POLL_INTERVAL_MS = 4 * 60 * 1000`（`document.visibilityState === "visible"` の間のみ 4 分間隔、`hidden` で即時タイマー停止）
- オンライン復帰（`online` イベント）で即時同期、`offline` イベントでステータスを即時更新。
- テスト容易性のため `setTimeout` / `clearTimeout` / `setInterval` / `clearInterval` / `now` を差し替え可能にする。

### 4.3 5 状態の同期ステータス判定（仕様書 6.4 節）
優先順位順に判定し、ヘッダー `#sync-status-badge` へ反映する：
1. **同期中** (`🔄 同期中...`): `isSyncing === true`
2. **要対応** (`🔴 要対応`): `lastError?.kind === "unauthorized" || "groups_json_invalid"`、またはいずれかのグループに `## ` コンフリクトセクションが存在
3. **オフライン** (`⚫ オフライン`): `!navigator.onLine`、未設定、または `lastError?.kind === "network"`
4. **未同期あり** (`🟡 未同期 (N)`): `dirtyCount > 0`
5. **同期済み** (`🟢 同期済み`): 未同期ゼロ・直近通信成功（タップで最終同期時刻をトースト表示）

---

## 5. 検証方法

1. **自動テスト（`npm test`）**:
   - `tests/syncEngine.test.js` で以下をモック GitHub サーバー（インメモリ模倣 `fetchFn`）に対して検証する：
     - 排他制御: 同時 2 回呼び出しでも並走せず、同期中のローカル変更予約で完了後に 1 回だけ再同期すること
     - `ETag` / `304`: リモート未変更・ローカル変更なしのとき追加 API 呼び出しゼロで完了すること
     - 直列 Push 順序: 画像 → タスク → 削除＆`groups.json` → アーカイブ追記 の順に **最大同時実行数 = 1** で実行され、案 B のコミットメッセージが送られること
     - 同期完了後に未参照かつ `uploaded: true` のローカル画像キャッシュが GC されること
     - リモート更新のみのグループが Pull で反映され、未キャッシュ画像がオンデマンド取得＆IndexedDB キャッシュされること
     - `SHA` 不一致時に `mergeConflictedMarkdown()` で両方残り、ステータスが `attention` になること
     - `groups.json` 構文エラー時にローカルが上書きされず同期中断され、`attention` になること
     - `401` およびネットワークエラー時の適切なステータス遷移（`attention` / `offline`）
     - `syncScheduler`: デバウンス統合、30 秒クールダウン、`hidden` 時のポーリング停止
2. **実リポジトリ動作確認（ユーザー手元ブラウザ）**:
   - タスク追加・編集・画像添付・アーカイブ実行後に 2.5 秒で自動 Push され、GitHub の Private リポジトリに `tasks/*.md`, `groups.json`, `assets/*.jpg`, `archive/*_2026.md` が仕様通りのフォーマット・コミットメッセージで反映されること。
   - 別タブ／シークレットウィンドウ（または GitHub Web 画面からの手編集）で変更し、手動リロードボタン `↻` で Pull されること。

---

## 6. 完了条件

- 新規 3 ファイル・更新 6 ファイルが計画通りに実装され、`npm test` が全件パスすること。
- 外部依存ゼロ・CSP 違反ゼロ・`innerHTML` 不使用が維持されていること。
- 実装結果を `docs/walkthroughs/walkthrough_07_sync_engine.md` に記録すること。
