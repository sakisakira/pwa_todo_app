# 実装報告書 20: ドッグフーディング改善一括対応（スマホ行タップ展開・グループ順序同期修正・新規グループ上部追加・起動時白画面対策・競合解決コミットログ）（v1.3.7）

- 作成日時: 2026-12-13 22:10
- 関連計画: `docs/plans/plan_20_dogfooding_ux_group_sync_and_startup.md`
- 対象バージョン: `v1.3.7`
- 仕様変更の有無: あり（`docs/spec_v_2_5.md` 6.3 節に `conflict: resolve tasks/{id}.md ({グループ名})` を追記）

---

## 1. 実施した変更

### 1.1 スマホでのタスク／サブタスク行タップによるメニュー開閉（項目 1）
- `html/js/ui/taskList.js`:
  - モバイル幅（`max-width: 768px`）でタスク行（`.task-main-row`）およびサブタスク行（`.subtask-item`）のタイトル・余白をタップした際に、右端の `…` ボタンと同じ操作メニューを開閉できるようにした。
  - チェックボックス・`≡` ハンドル・`📝 メモ` / `🖼 画像 (N)` バッジ・`…` ボタン・展開済みアクションボタン配下のクリックは `shouldIgnoreRowMenuClick()` で除外し、既存操作への誤爆を防止した。
- `html/css/app.css`:
  - モバイル幅の `.task-body` / `.subtask-title` に `cursor: pointer` を設定した。

### 1.2 グループ順序同期のバグ修正＆新規グループの先頭追加（項目 2・3）
- `html/js/storage/todoStore.js`:
  - `manifestMeta` に `reordered` フラグを追加し、永続化・復元・初期化の各経路で引き継ぐようにした。
  - `createGroup()` を `unshift` へ変更し、全グループの `order` を 0 から振り直して `storage.putGroups(groups)` で全件保存し、`manifestMeta.reordered = true` を立てるようにした。
  - `reorderGroup()` でも `manifestMeta.reordered = true` を立てるようにした。
- `html/js/domain/merge.js`:
  - `mergeGroupsManifest()` に `preserveLocalOrder` オプションを追加し、ローカルで並び替え／新規作成があった場合はローカル並び順をベースにマージしてリモート側の未知グループを末尾補完するようにした。`preserveLocalOrder: false` の場合も新規ローカルグループを先頭側へ配置するようにした。
- `html/js/sync/syncEngine.js`:
  - Step 2 の `mergeGroupsManifest()` へ `preserveLocalOrder: Boolean(manifestMeta.reordered)` を渡すようにした。
  - Step 3-3 の `groups.json` Push 後 CAS チェックで `storage.getAllGroups()` の並び順（ID 列）も比較し、Push 中にグループ並び替えが割り込んだ場合は `dirty: true` / `reordered: true` / `resyncRequested = true` として取りこぼさず再 Push するようにした。

### 1.3 起動時白画面対策とオフラインキャッシュ状態表示（項目 4）
- `html/sw.js`:
  - `shouldHandleRequest()` で末尾スラッシュなし scope URL（例: `/pwa_todo_app`）も処理対象に含め、リダイレクト待ちによるキャッシュミスを防止した。
  - `matchAppCache()` を導入し、現行 `CACHE_NAME` でヒットしなかった場合も残存する他の `pwa-todo-app-v*` キャッシュを先に探してからネットワークへフォールバックするようにした。
- `html/js/storage/db.js`:
  - `openDatabase()` に 4 秒タイムアウト＋1 回自動リトライを追加し、iOS WebKit 復帰時の IndexedDB オープン遅延・ハングに対する耐性を高めた。
- `html/index.html`, `html/css/app.css`, `html/js/ui/settingsModal.js`, `html/js/main.js`:
  - `online` 復帰時に `navigator.serviceWorker.controller` が未設定であれば自動で `registerServiceWorker()` を再試行するようにした。
  - `⚙` 設定モーダル下部に `アプリ: v1.3.7 / オフラインキャッシュ: 有効（または未有効）` を表示する `#settings-app-info` を追加した。

### 1.4 コンフリクト解決のコミットログ記録（項目 5）
- `html/js/storage/todoStore.js`:
  - `resolveConflictSection()` で競合解決時に `group.conflictResolved = true` を保存するようにした。
- `html/js/sync/syncEngine.js`:
  - Step 3-2 の通常 Push 時、`group.conflictResolved` が `true` であればコミットメッセージを `conflict: resolve ${group.file} (${group.name})` とし、`commitGroupSyncResult()` のフラグクリア時に `conflictResolved: false` へ戻すようにした。
- `docs/spec_v_2_5.md`:
  - 6.3 節のコミットメッセージ規約および改訂履歴へ `conflict: resolve tasks/{id}.md ({グループ名})` を追記した。

### 1.5 バージョン更新・テスト
- `html/js/main.js`（`APP_VERSION`）・`html/sw.js`（`CACHE_VERSION`）・`package.json`（`version`）を `"1.3.7"` に更新した。
- テスト追加・更新：
  - `tests/merge.test.js`: `preserveLocalOrder: true` でローカル順序が保持されるテストを追加し、新規グループ先頭配置へ既存テストを更新。
  - `tests/todoStore.test.js` / `tests/conflictFallback.test.js`: 新規グループ先頭追加と `manifestMeta.reordered` 検証を更新。
  - `tests/syncEngine.test.js`: リモート更新＋Push 中割り込み時のグループ順序同期テスト、`conflict: resolve` コミットメッセージテストを追加。
  - `tests/pwa.test.js`: 末尾スラッシュなし scope URL でのキャッシュ応答テストを追加。

---

## 2. 検証結果

- `npm test`（`node --test`）: **92 passed / 0 failed**
  - 新規テスト 4 件および `tests/pwa.test.js`（バージョン一致 `1.3.7`・プリキャッシュ網羅・CSP・セキュリティ静的検査）を含め全テストがパス。

---

## 3. 実機確認ポイント

1. スマホでタスクやサブタスクのタイトル付近をタップして操作メニューが開閉し、チェックボックス・`≡`・`📝 メモ`・`🖼 画像` が干渉しないこと。
2. グループ順序を並び替え・新規グループ作成（先頭追加）したあと、別端末へ同期して順序が一致すること。
3. `⚙` 設定モーダル下部に `アプリ: v1.3.7 / オフラインキャッシュ: 有効` と表示され、次回以降の起動で白画面待ちが発生しなくなること。
4. コンフリクト解決後の GitHub コミット履歴に `conflict: resolve tasks/...` が記録されること。
