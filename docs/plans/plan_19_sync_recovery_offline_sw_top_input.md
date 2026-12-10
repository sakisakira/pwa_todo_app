# 実装計画 19: 同期エラー可視化＆自己回復・オフライン SW 登録バグ修正・タスク上部追加（v1.3.5）

- 作成日時: 2026-12-10 21:20
- 対象バージョン: `v1.3.4` → `v1.3.5`
- 仕様変更の有無: なし（既存仕様 6.1〜7.3 の堅牢化・バグ修正および UI 配置改善のため `docs/spec_v_2_5.md` の構造変更は不要）

---

## 1. 背景と判明した根本原因

実機（iPhone PWA）での利用から以下の 3 件が報告された。調査の結果、致命的な不具合 2 件について明確な原因を特定した。

### 課題 1: 同期中にホーム画面へ戻ってから同期不能になり、タスクキル後も復帰しない
1. **エラーの完全な隠蔽（最大の原因調査阻害）**:
   - `syncEngine.js` の `computeSyncStatus()` が `401`・`groups.json` 破損・`network` 以外のエラー（`409 Conflict`・`404`・`403`・`422`・`uninitialized`・`api_error`・IndexedDB 例外）をすべて `🟡 未同期 (N)` の裏に隠しており、`main.js` も警告バナー・手動同期失敗トーストを出さないため、失敗し続けていても「無反応」に見えて原因が分からなくなる。
   - さらに `syncEngine.js` の `catch` 節内 `await saveSyncState()` が未保護のため、DB 障害時に二重例外が発生する。
2. **`409 Conflict` / 古い SHA からの自己回復不足**:
   - 同期途中に中断された直後や `git/trees` の一時的なキャッシュ差分で `putFileText()` が `409 Conflict` を返した場合、最新ファイルを取り直して非破壊マージへフォールバックせず、そのまま同期全体が失敗する。
   - `localPending` や `lastError` がある状態でも古い `lastTreeETag` を先に送っていた。
3. **iOS WebKit のバックグラウンド切断対策不足**:
   - `db.js` が起動時に開いた 1 本の `IDBDatabase` 接続をずっと使い回しており、iOS でバックグラウンド切断（`onclose` / `InvalidStateError`）が起きると再接続しない。
   - `main.js` の `pagehide` ハンドラが `syncScheduler.stop()` で全イベントリスナー（`visibilitychange` / `online` / `offline`）を永久解除してしまい、`pageshow` で再開していない。
   - `githubClient.js` の `fetch()` にタイムアウト（`AbortController`）がなく、バックグラウンド移行でソケットが凍結すると `isSyncing` が長時間解放されない恐れがある。

### 課題 2: 電波が弱い環境で白画面になり、機内モードでもオフライン起動できない
- **決定的なバグを `html/js/main.js`（489〜502 行）で特定**:
  - `bootApp()` が `await createIndexedDbAdapter()` → `await store.init()` → `await syncEngine.init()` の 3 つの非同期処理を待った**あと**に `window.addEventListener("load", () => registerServiceWorker(...))` を登録していた。
  - すでに `window` の `load` イベントは発火済み（`document.readyState === "complete"`）になっているため、**`sw.js` が一切登録されない**状態になっていた。
  - その結果、新 URL（`pwa_todo_app`）では Service Worker によるオフラインプリキャッシュが機能せず、弱電波で白画面停止・機内モードで起動不能となっていた。

### 課題 3: タスク入力欄を上に戻し、新規タスクをリスト先頭（上）へ追加したい
- Plan 16 で入力欄を下部へ移したのは「新規タスクが末尾（下）に追加されるため見えない」問題の対策だったが、**入力欄を上に戻しつつ新規タスクもリスト先頭（`unshift`）へ追加する**方が、iOS のキーボード／ホームバーとの干渉もなく、追加した直後のタスクもすぐ下に現れて自然で使いやすい。

---

## 2. 設計・修正方針

### 2.1 Service Worker 登録漏れ修正とオフライン起動の確実化（課題 2）
- `html/js/main.js`:
  - `bootApp()` の先頭付近で `document.readyState === "complete"` を判定し、すでにロード済みなら即座に `registerServiceWorker()` を呼び出す（未完了時のみ `load` に `{ once: true }` で登録）。
- `html/sw.js`:
  - ナビゲーションリクエスト（`event.request.mode === "navigate"`）は `cache.match("./index.html", { ignoreSearch: true })` およびフォールバック `caches.match(...)` により、クエリ付き URL や弱電波時でもキャッシュから即座に画面を返す（ネットワーク待ちで白画面にならない）。
  - サブリソース取得も `ignoreSearch: true` でキャッシュ優先とし、オフライン時のネットワーク失敗を安全にハンドリングする。

### 2.2 同期エラーの完全可視化・自己回復・iOS ライフサイクル強化（課題 1）
- `html/js/storage/db.js`:
  - `createIndexedDbAdapter()` に自動再接続ヘルパー `withDb(operation)` を導入する。
  - `db.onclose` / `db.onversionchange` 検知時に接続キャッシュを破棄し、トランザクション実行時に `InvalidStateError` が発生した場合も 1 回だけ自動で `openDatabase()` し直して再試行する。
- `html/js/sync/githubClient.js`:
  - `request()` に `AbortController` によるリクエストタイムアウト（デフォルト 25 秒、テスト用に `timeoutMs` 注入可）を追加し、タイムアウト時は `RemoteStorageError({ code: "network" })` として安全に打ち切る。
- `html/js/sync/syncEngine.js`:
  - **エラー可視化**: `computeSyncStatus()` で `network` 以外のすべての `lastError`（`unauthorized`, `groups_json_invalid`, `uninitialized`, `conflict`, `not_found`, `api_error`）を `attention`（`🔴 要対応`）として返す。
  - **二重例外防止**: `catch` 節内の `await saveSyncState()` を `try { ... } catch {}` で保護し、同期途中に 1 つでも成功したグループがあれば `finally` / `catch` で `store.reloadFromStorage()` を安全に反映する。
  - **ETag 最適化と `409 Conflict` 自己回復**:
    - `localPending || lastError` があるときは最初から `client.getTree(null)` を取得する。
    - Step 3-2 の通常 `putFileText()` で HTTP `409`（`code === "conflict"`）または `422` が返った場合は即失敗にせず、自動で `client.getFileText(group.file)` から最新を取り直して非破壊マージ（`mergeConflictedMarkdown`）へフォールバックする。
    - 同期失敗時は `lastTreeETag = null` をクリアして次回再試行が必ず最新ツリーを読むようにする。
- `html/js/main.js`:
  - `onStatusChange` で `unauthorized`・`groups_json_invalid` 以外のエラー（`api_error`・`conflict`・`not_found`・`uninitialized` 等）についても、**具体的なエラーメッセージと「再同期」ボタン付きの赤バナー**を表示する。
  - 手動同期（`↻` ボタンまたは `🟡 未同期` バッジ押下）がエラー終了した際に、具体的な理由を赤トーストでも表示する。
  - `pagehide` で `syncScheduler.stop()` と `blobUrlManager.revokeAll()` を永久実行するのをやめ、カメラ停止のみ行う（ポーリング停止は既存の `visibilitychange: hidden` に任せ、`pageshow` で復帰時に `syncScheduler.handleVisibilityChange("visible")` を呼んで確実に同期を再開する）。

### 2.3 タスク入力欄の上部復帰と新規タスクの先頭追加（課題 3）
- `html/index.html`:
  - `#add-task-form` を `#task-list-region` の上へ戻す（スマホ 1 行コンパクト用の `#new-task-due-toggle` `📅` ボタンはそのまま維持）。
- `html/css/app.css`:
  - `.add-task-form` から下部スティッキー固定（`position: sticky; bottom: 0;`・負マージン・下部影）を取り除き、上部配置向けのすっきりした余白へ調整する（スマホ 1 行＋`📅` 展開レイアウトは維持）。
  - `.toast-region` の `bottom` を `calc(var(--space-4) + env(safe-area-inset-bottom))` に戻し、`.main-content` 下部に `env(safe-area-inset-bottom)` の余白を確保する。
- `html/js/storage/todoStore.js`:
  - `addTask()` で `mainSection.tasks.push(...)` を `mainSection.tasks.unshift(...)` に変更し、新規タスクが常にリスト先頭（インデックス `0`）に追加されるようにする。
- `html/js/ui/taskList.js`:
  - 追加直後のハイライト対象インデックスを `0`（先頭タスク）へ変更し、空リスト案内文言を「上の入力欄から追加してください。」に戻す。

### 2.4 バージョン更新・テスト
- `html/js/main.js`（`APP_VERSION`）・`html/sw.js`（`CACHE_VERSION`）・`package.json`（`version`）を `"1.3.5"` に更新する。
- テスト追加・更新：
  - `tests/todoStore.test.js` / `tests/conflictFallback.test.js`: `addTask()` の先頭追加（`unshift`）仕様に合わせてインデックス検証を更新＋先頭追加の明示テストを追加。
  - `tests/syncEngine.test.js`: Step 3-2 の `409 Conflict` 発生時に自動で最新ファイル取得＋非破壊マージへ自己回復すること、`api_error` 等が `attention` ステータスとして可視化されることのテストを追加。
  - `tests/pwa.test.js`: `main.js` が `document.readyState === "complete"` でも確実に Service Worker 登録を呼ぶことの回帰テストを追加。

---

## 3. 変更対象ファイル

| ファイル | 変更内容 |
| :--- | :--- |
| `html/js/main.js` | SW 登録の `readyState` 修正、`pagehide`/`pageshow` 修正、全同期エラーのバナー＆手動失敗トースト表示、`APP_VERSION` を `1.3.5` へ更新 |
| `html/sw.js` | `ignoreSearch: true` でのキャッシュ優先応答と安全なエラー処理、`CACHE_VERSION` を `1.3.5` へ更新 |
| `html/js/storage/db.js` | `IDBDatabase` 切断時の自動再接続・1 回リトライ |
| `html/js/sync/githubClient.js` | `AbortController` によるリクエストタイムアウト（デフォルト 25 秒） |
| `html/js/sync/syncEngine.js` | 全エラーの `attention` 化、Step 3-2 `409` 自己回復マージ、`saveSyncState` 安全化、部分成功時のストア再読込 |
| `html/js/storage/todoStore.js` | `addTask()` を `unshift`（リスト先頭追加）に変更 |
| `html/js/ui/taskList.js` | 新規タスクのハイライト対象を先頭（`index 0`）へ変更、空リスト案内文言を「上の入力欄」へ戻す |
| `html/index.html` | `#add-task-form` を `#task-list-region` の上へ戻す |
| `html/css/app.css` | `.add-task-form` の上部配置スタイル調整、`.toast-region`・`.main-content` 下部余白調整 |
| `package.json` | `version` を `1.3.5` へ更新 |
| `tests/*.test.js` | 先頭追加テスト、409 自己回復・エラー可視化テスト、SW 登録回帰テスト |

---

## 4. 検証計画

1. **自動テスト (`npm test`)**: 新規回帰テストを含む全テストがパスすること。
2. **実機検証（デプロイ後・重要）**:
   - iPhone PWA をオンラインで 1 回開き、v1.3.5 へ更新する。
   - **課題 1 確認**: これまで止まっていた `🟡 未同期 (2)` がそのまま自動復旧して同期完了するか、もし GitHub 側の固有エラーがある場合は赤バナーに正確なエラー内容が表示されること。
   - **課題 2 確認**: 更新後に一度リロードし、機内モード（完全オフライン）に切り替えてタスクキル→PWA 再起動しても、白画面にならずキャッシュから即座に起動・編集できること。
   - **課題 3 確認**: 上部の入力欄から追加したタスクがすぐ下（リスト最上部）にハイライト表示されること。
