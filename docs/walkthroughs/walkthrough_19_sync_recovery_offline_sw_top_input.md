# 実装報告書 19: 同期エラー可視化＆自己回復・オフライン SW 登録バグ修正・タスク上部追加（v1.3.5）

- 作成日時: 2026-12-10 21:30
- 関連計画: `docs/plans/plan_19_sync_recovery_offline_sw_top_input.md`
- 対象バージョン: `v1.3.5`
- 仕様変更の有無: なし

---

## 1. 実施した変更

### 1.1 オフライン起動・弱電波での白画面バグ修正（課題 2）
- `html/js/main.js`:
  - `bootApp()` の先頭付近（非同期の IndexedDB 初期化を待つ前）で `document.readyState === "complete"` を確認し、すでにロード済みであれば即座に `registerServiceWorker()` を呼ぶように修正した（従来は 3 回の `await` 後に `window.addEventListener("load", ...)` を登録していたため、`load` 発火済みで SW が登録されない致命的な不具合があった）。
- `html/sw.js`:
  - ナビゲーション・サブリソース応答で `{ ignoreSearch: true }` によるキャッシュ優先検索および `caches.match` フォールバックを行い、ネットワーク失敗時も安全に `503` 応答を返すようにした。

### 1.2 同期エラーの可視化・`409` 自己回復・iOS PWA ライフサイクル強化（課題 1）
- `html/js/storage/db.js`:
  - `createIndexedDbAdapter()` に自動再接続ヘルパー `withDb()` を導入した。`onclose` / `onversionchange` で接続キャッシュを破棄し、iOS WebKit のバックグラウンド切断（`InvalidStateError` / `UnknownError`）時も 1 回自動で再接続リトライする。
- `html/js/sync/githubClient.js`:
  - `request()` に `AbortController` タイムアウト（デフォルト 25 秒、テスト用に `timeoutMs` 注入可）を追加し、バックグラウンド凍結による通信ハングを `code: "network"` として安全に打ち切るようにした。
- `html/js/sync/syncEngine.js`:
  - `computeSyncStatus()` で `network` 以外のすべての `lastError`（`unauthorized`, `groups_json_invalid`, `uninitialized`, `conflict`, `not_found`, `api_error`）を `attention`（`🔴 要対応`）として返すようにした。
  - Step 1 で `localPending || lastError` があるときは最初から最新ツリー（`getTree(null)`）を取得するようにした。
  - Step 3-2 の通常 `putFileText()` で HTTP `409`（`conflict`）または `422` が返った場合、即失敗せず最新ファイルを取得して非破壊マージへ自動フォールバックする `mergeAndPushConflictedGroup()` を導入した。
  - `syncNow()` の `catch` 節で非ネットワークエラー時に `lastTreeETag = null` をクリアし、`store.reloadFromStorage()` と `saveSyncState()` を個別に `try/catch` で保護した。
- `html/js/main.js`:
  - `onStatusChange` で全非ネットワークエラーに対し具体的なエラーメッセージ付き赤バナー（「再同期」／「設定を開く」ボタン付き）を表示するようにした。
  - 手動同期（`↻` ボタン・`🟡 未同期` バッジ・バナーの「再同期」）がエラー終了した際に赤トーストでも詳細を表示する `runManualSync()` を追加した。
  - `pagehide` で `syncScheduler.stop()` / `blobUrlManager.revokeAll()` を永久実行していたのをやめ、カメラ停止のみに限定。`pageshow`（`event.persisted`）で復帰時に `syncScheduler.handleVisibilityChange("visible")` を呼んで同期を再開するようにした。

### 1.3 タスク入力欄の上部復帰と新規タスクの先頭追加（課題 3）
- `html/index.html` & `html/css/app.css`:
  - `#add-task-form` を `#task-list-region` の上へ戻し（スマホ 1 行＋`📅` 期限トグルは維持）、下部スティッキー固定スタイルを外して上部配置・`.toast-region` / `.main-content` 下部 Safe Area 余白を整えた。
- `html/js/storage/todoStore.js`:
  - `addTask()` を `mainSection.tasks.unshift(...)` へ変更し、新規タスクが常にリスト先頭（インデックス `0`）に追加されるようにした。
- `html/js/ui/taskList.js`:
  - 追加直後のハイライト対象インデックスを `0` に変更し、空リスト案内文言を「上の入力欄から追加してください。」に戻した。

### 1.4 バージョン更新・テスト
- `html/js/main.js`（`APP_VERSION`）・`html/sw.js`（`CACHE_VERSION`）・`package.json`（`version`）を `"1.3.5"` に更新した。
- テスト更新＆追加：
  - `tests/todoStore.test.js`, `tests/conflictFallback.test.js`, `tests/syncEngine.test.js`: `addTask()` 先頭追加仕様に合わせて既存テストを更新し、先頭追加の明示検証を追加。
  - `tests/syncEngine.test.js`: Step 3-2 `409 Conflict` の自動自己回復マージテスト、非ネットワーク API エラー（403）の `attention` 可視化テストを追加。
  - `tests/pwa.test.js`: `main.js` が `document.readyState === "complete"` でも SW 登録を行うことおよび `pagehide` で `syncScheduler.stop()` を呼ばないことの回帰テストを追加。

---

## 2. 検証結果

- `npm test`（`node --test`）: **88 passed / 0 failed**
  - 新規回帰テスト 3 件および `tests/pwa.test.js`（バージョン一致 `1.3.5`・プリキャッシュ網羅・CSP・セキュリティ静的検査）を含め全テストがパス。

---

## 3. 実機（iPhone PWA）での確認手順

1. `main` へ Push して GitHub Pages のデプロイ完了（✅）を待つ。
2. オンライン環境で iPhone PWA を開き、リロードして v1.3.5 を読み込む（今まで SW が未登録だったため、通常の再読み込みまたはタスクキル→再起動でそのまま v1.3.5 が読み込まれ、SW プリキャッシュも初回登録されます）。
3. **同期確認**: 止まっていた `🟡 未同期 (2)` が自動同期して `🟢 同期済み` に戻るか確認する（もし GitHub 側のエラーが残っている場合は赤バナー・トーストに具体的な原因が表示されるため、そのメッセージを教えてください）。
4. **オフライン確認**: 一度画面を開き直してから機内モードにし、タスクキル→PWA 起動しても白画面にならず即座に開いて操作できることを確認する。
5. **上部入力確認**: 上の入力欄からタスクを追加した際、すぐ下（リスト最上部）に薄青ハイライト付きで追加されることを確認する。
