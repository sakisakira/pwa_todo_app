# 実装計画 22: タスク削除・グループ削除の非破壊アーカイブ化（`archive/` 退避の統一）（v1.3.9）

- 作成日時: 2026-12-17 21:00
- 対象バージョン: `v1.3.8` → `v1.3.9`
- 仕様変更の有無: あり（5.3 節のアーカイブ仕様にタスク削除・グループ削除時の退避形式および 6.3 節のコミットメッセージ規約を追記するため `docs/spec_v_2_5.md` を更新する）

---

## 1. 背景と目的

現行仕様では、完了済みタスクのみ「完了済みを整理」で `archive/{id}_{year}.md` へ退避される一方、タスクの削除（`×`）やグループの削除（`×`）は `tasks/{id}.md` から即座に消去（グループ削除は GitHub 上で `DELETE`）される仕組みだった。

Git のコミット履歴を掘れば復元自体は可能だが、終わったプロジェクト用グループを丸ごと片付けたい場合や誤操作による削除時にも、通常の `archive/` ファイル一覧・GitHub 検索からすぐ見返せる方が Local-First / プレーンテキスト長期保存の思想に合う。

そこで本計画では、**タスク削除・グループ削除を既存の完了アーカイブと並列に `archive/{id}_{year}.md` へ退避する非破壊モデル**へ統一し、完了（`- [x]`）と削除（`- `＋`` `deleted:YYYY-MM-DD` ``）を一目で区別できるようにする。

---

## 2. 出力フォーマット仕様

### 2.1 完了アーカイブ（従来どおり）
```markdown
- [x] 牛乳を買う `due:2026-12-10` `repeat:weekly`
```

### 2.2 タスク単体削除（`×`）
- 未完了・完了済みを問わず、チェックボックスなしの箇条書き `- ` と末尾トークン `` `deleted:YYYY-MM-DD` `` でシリアライズし、配下のメモ（`  > `）・サブタスク・画像リンクをすべて保持する。
```markdown
- やっぱり買わなくてよくなった物 `due:2026-12-20` `deleted:2026-12-17`
  > 別の店で代用できたので削除
  - [ ] サイズ確認
  - ![売り場写真](../assets/20261215_d4e5f6.jpg)
```

### 2.3 グループ削除（`×`）
- **空グループ（タスク 0 件）**: 余計なアーカイブファイルを作らずそのまま削除する。
- **タスクが 1 件以上あるグループ**:
  - `archive/{id}_{year}.md` の末尾へ見出し **`## グループ削除 (YYYY-MM-DD)`** を追加し、グループ内の全セクションのタスクを以下のルールで退避する：
    - 完了済みタスク（`completed: true`）→ 従来の完了アーカイブそのまま **`- [x] ...`**
    - 未完了タスク（`completed: false`）→ 削除形式 **`- ... `deleted:YYYY-MM-DD``**
```markdown
# ToDo App (2026 アーカイブ)

- [x] 以前完了してアーカイブ済みのタスク

## グループ削除 (2026-12-17)

- [x] 完了済みだが未アーカイブだったタスク
- 未完了のまま残っていたタスク `due:2026-12-25` `deleted:2026-12-17`
  > やりかけメモ
  - [ ] サブタスク1
```

---

## 3. 詳細設計

### 3.1 削除タスク用シリアライザの追加（`html/js/domain/markdown.js`）
- `serializeDeletedTask(task, deletedDate)` を追加する。
  - タスク行は `- ${task.title}` に続けて有効な `due:`・`repeat:`・`` `deleted:${deletedDate}` `` を順に出力する。
  - 配下のメモ（`  > `）・サブタスク・画像リンクの出力は `serializeTask()` と共通ヘルパー `serializeTaskChildren(task)` へ切り出して重複を避ける。

### 3.2 `todoStore.js` の `deleteTask()` / `deleteGroup()` のアーカイブキュー投入
- `deleteTask(groupId, sectionIndex, taskIndex, deletedDate = formatLocalDate())`:
  - 対象タスクを削除したうえで、`serializeDeletedTask(removedTask, deletedDate)` を `storage.enqueueArchive()` へ積む（`archiveFile = buildArchiveFilePath(group.id, year)`、`kind: "deleted_task"`、`taskCount: 1`）。
  - `pendingArchiveCount += 1` として未同期カウントにも反映する。
- `deleteGroup(groupId, deletedDate = formatLocalDate())`:
  - 削除対象グループ内の全セクションからタスクを収集する。
  - 1 件以上あれば、完了タスクは `serializeTask()`、未完了タスクは `serializeDeletedTask(task, deletedDate)` で整形し、`## グループ削除 (${deletedDate})\n\n${lines}` を `storage.enqueueArchive()` へ積む（`kind: "deleted_group"`、`taskCount: allTasks.length`、`pendingArchiveCount += 1`）。
  - 0 件（空グループ）の場合は `archiveQueue` へ積まず、そのまま削除する。
  - ※ 既存の `deletedGroupIds` 記録・`storage.deleteGroup()`・`manifestMeta.dirty = true` は従来どおり維持し、同期時に Step 3-3 で `tasks/{id}.md` を削除し、Step 3-4 で `archive/{id}_{year}.md` へ退避内容を書き込む。

### 3.3 `syncEngine.js` Step 3-4 の同一アーカイブファイル集約＆整形
- 連続削除などで同一の `archiveFile` 宛てに複数の `archiveQueue` エントリが溜まった場合、**同じ `archiveFile` ごとに 1 回の `GET`＋1 回の `PUT` にまとめて追記**する（API コール節約＆コミット履歴の簡潔化）。
- 結合時の空行整形：
  - `## グループ削除 (...)` のように見出しで始まるブロックを既存内容へ追記するときは、見出しの前に必ず空行を 1 行入れる。
  - 新規作成ファイル（`# {グループ名} ({年} アーカイブ)\n\n` の直後）に追記するときは不要な二重空行を作らない。
- コミットメッセージ：
  - グループ削除アーカイブのみ（または含む）バッチ：`archive: archive deleted group ${archiveFile} (${groupLabel})`
  - 通常の完了／削除タスク追記バッチ：`archive: append ${totalTaskCount} task(s) to ${archiveFile} (${groupLabel})`

### 3.4 グループ削除確認ダイアログの改善（`html/js/ui/groupSidebar.js`）
- グループ削除ボタン（`×`）押下時の `window.confirm` 文言をタスク件数に応じて分かりやすくする：
  - 空グループ（0 件）：`空のグループ「${group.name}」を削除しますか？`
  - タスクあり：`グループ「${group.name}」（未完了 ${activeCount} 件・完了済み ${completedCount} 件）を削除しますか？\n含まれるタスクは archive/ へ退避されます。`

### 3.5 ドキュメント・バージョン・テスト
- `docs/spec_v_2_5.md`:
  - 5.3 節に「タスク削除・グループ削除の非破壊アーカイブ」仕様（`- タイトル \`deleted:YYYY-MM-DD\`` および `## グループ削除 (YYYY-MM-DD)`）を追記する。
  - 6.3 節のコミットメッセージ規約に `archive: archive deleted group archive/{id}_{year}.md ({グループ名})` を追記し、改訂履歴へ記録する。
- `html/js/main.js`（`APP_VERSION`）・`html/sw.js`（`CACHE_VERSION`）・`package.json`（`version`）を `"1.3.9"` へ更新する。
- テスト追加・更新：
  - `tests/markdown.test.js`: `serializeDeletedTask()` が `- タイトル \`due:...\` \`deleted:YYYY-MM-DD\`` と配下のメモ・サブタスク・画像リンクを正しく出力することを検証。
  - `tests/todoStore.test.js`: `deleteTask()` とタスクあり／空グループの `deleteGroup()` の `archiveQueue` 投入挙動（空グループは積まない、グループ削除時は完了 `- [x]` と未完了 `- ... deleted:` が混在出力される）を検証。
  - `tests/syncEngine.test.js`: 連続 `deleteTask()` の同一 `archiveFile` バッチ 1 コミット追記、およびタスクあり `deleteGroup()` 同期時に `tasks/{id}.md` 削除＋`archive/{id}_{year}.md` への `## グループ削除` 追記＋コミットメッセージを検証。

---

## 4. 変更対象ファイル

| ファイル | 変更内容 |
| :--- | :--- |
| `html/js/domain/markdown.js` | `serializeTaskChildren()` 切り出し＆`serializeDeletedTask()` 追加 |
| `html/js/storage/todoStore.js` | `deleteTask()`・`deleteGroup()` の `archiveQueue` 投入と `pendingArchiveCount` 更新 |
| `html/js/sync/syncEngine.js` | Step 3-4 の同一 `archiveFile` バッチ追記・見出し空行整形・グループ削除用コミットメッセージ |
| `html/js/ui/groupSidebar.js` | グループ削除確認ダイアログに未完了／完了件数と `archive/` 退避案内を表示 |
| `docs/spec_v_2_5.md` | 5.3 節・6.3 節・改訂履歴の更新 |
| `html/js/main.js` / `html/sw.js` / `package.json` | バージョンを `1.3.9` に更新 |
| `tests/markdown.test.js` / `tests/todoStore.test.js` / `tests/syncEngine.test.js` | 削除アーカイブ・グループ削除アーカイブ・バッチ追記のテスト追加 |

---

## 5. 検証計画

1. **自動テスト (`npm test`)**: 新規追加テストを含む全テストがパスすること。
2. **実機確認**:
   - 単体タスクを `×` 削除して同期後、GitHub の `archive/{id}_{year}.md` に `- タスク名 \`deleted:YYYY-MM-DD\`` が追記されること（連続削除も 1 コミットにまとまること）。
   - タスク（未完了＋完了済み）が入ったテスト用グループを削除すると、件数入り確認ダイアログが出て、同期後に `tasks/{id}.md` が消え、`archive/{id}_{year}.md` に `## グループ削除 (YYYY-MM-DD)` 以下で退避されること。
   - 空のテスト用グループを削除したときは余計な `archive/` ファイルが作られないこと。
