# 実装報告書 22: タスク削除・グループ削除の非破壊アーカイブ化（`archive/` 退避の統一）（v1.3.9）

- 作成日時: 2026-12-17 21:08
- 関連計画: `docs/plans/plan_22_archive_on_delete.md`
- 対象バージョン: `v1.3.9`
- 仕様変更の有無: あり（`docs/spec_v_2_5.md` の 5.3 節・6.3 節・改訂履歴を更新）

---

## 1. 実施した変更

### 1.1 削除タスク用シリアライザの追加
- `html/js/domain/markdown.js`:
  - メモ・サブタスク・画像リンクの共通子行シリアライズを `serializeTaskChildren()` へ切り出した。
  - 削除タスクを `- タイトル \`due:...\` \`repeat:...\` \`deleted:YYYY-MM-DD\``（チェックボックスなしの箇条書き＋削除日、子行すべて保持）で出力する `serializeDeletedTask(task, deletedDate)` を追加した。

### 1.2 タスク削除・グループ削除時の非破壊 `archive/` 退避
- `html/js/storage/todoStore.js`:
  - `deleteTask()`: 削除したタスクを `serializeDeletedTask()` で整形し、`archiveQueue`（`kind: "deleted_task"`）へ投入して `pendingArchiveCount` をインクリメントするようにした。
  - `deleteGroup()`:
    - 空グループ（タスク 0 件）は余計なアーカイブファイルを作らずそのまま削除する。
    - タスクが 1 件以上ある場合は、`## グループ削除 (YYYY-MM-DD)` 見出し配下に完了タスクは `- [x] ...`（`serializeTask()`）、未完了タスクは `- ... \`deleted:YYYY-MM-DD\``（`serializeDeletedTask()`）として `archiveQueue`（`kind: "deleted_group"`）へ投入したうえで削除処理を行うようにした。
- `html/js/ui/groupSidebar.js`:
  - グループ削除の確認ダイアログに「未完了 N 件・完了済み M 件を含み、`archive/` へ退避される」旨（空グループ時は「空のグループを削除しますか？」）を表示するように改善した。

### 1.3 `syncEngine.js` Step 3-4 のバッチ追記＆見出し整形
- `html/js/sync/syncEngine.js`:
  - Step 3-4 で同一 `archiveFile` 宛ての複数 `archiveQueue` エントリを 1 回の `GET`＋1 回の `PUT` にまとめて追記するようにした。
  - `## グループ削除 (...)` 見出しブロック追記時に前後空行を過不足なく整形し、グループ削除を含むバッチでは `archive: archive deleted group archive/{id}_{year}.md ({グループ名})` をコミットメッセージに使用するようにした。

### 1.4 仕様書・バージョン・テスト
- `docs/spec_v_2_5.md`: 5.3 節・6.3 節・改訂履歴にタスク削除／グループ削除の非破壊退避仕様とコミットメッセージ規約を追記した。
- `html/js/main.js`（`APP_VERSION`）・`html/sw.js`（`CACHE_VERSION`）・`package.json`（`version`）を `"1.3.9"` へ更新した。
- テスト追加：
  - `tests/markdown.test.js`: `serializeDeletedTask()` の出力形式（メモ・サブタスク・画像保持含む）を検証。
  - `tests/todoStore.test.js`: `deleteTask()` および空グループ／タスクありグループの `deleteGroup()` のキュー投入挙動を検証。
  - `tests/syncEngine.test.js`: 連続 `deleteTask()` の 1 コミットバッチ追記およびタスクあり `deleteGroup()` 同期時の `tasks/` 削除＋`archive/` 退避＋見出し整形＋コミットメッセージを検証。

---

## 2. 検証結果

- `npm test`（`node --test`）: **96 passed / 0 failed**
  - 新規テスト 3 件および `tests/pwa.test.js`（バージョン一致 `1.3.9`・プリキャッシュ網羅・CSP・セキュリティ静的検査）を含め全テストがパス。
