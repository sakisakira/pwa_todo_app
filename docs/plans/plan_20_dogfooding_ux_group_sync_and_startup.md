# 実装計画 20: ドッグフーディング改善一括対応（スマホ行タップ展開・グループ順序同期修正・新規グループ上部追加・起動時白画面対策・競合解決コミットログ）（v1.3.7）

- 作成日時: 2026-12-13 22:02
- 対象バージョン: `v1.3.6` → `v1.3.7`
- 仕様変更の有無: あり（6.3 節のコミットメッセージ規約に `conflict: resolve tasks/{id}.md ({グループ名})` を追記するため `docs/spec_v_2_5.md` を更新する）

---

## 1. 背景と対象 5 件

実運用（2026-12-13 ドッグフーディング）で見つかった以下の 5 件をまとめて対応する。

1. **スマホで右端の `…` を押さなくてもメニューを出したい**（行内の任意場所タップで開閉）
2. **グループの順序が同期されない**（マージ時のローカル順序破棄＋Push 中 CAS チェック漏れ）
3. **タスクグループも新規追加時はリストの一番上（先頭）に追加したい**
4. **起動直後に完全な白画面が約 10 秒出ることがある**（SW キャッシュヒット率向上・弱電波時の自動再登録・IDB オープンタイムアウト・設定画面での SW 状態可視化）
5. **コンフリクト解決をコミットログに残したい**（`conflict: resolve tasks/{id}.md ({グループ名})`）

---

## 2. 詳細設計

### 2.1 スマホでの任意場所タップによるタスク／サブタスクメニュー開閉（項目 1）
- `html/js/ui/taskList.js`:
  - `buildTaskCard()` の `.task-main-row` および `buildSubtaskArea()` の `.subtask-item` にクリックリスナーを追加する。
  - モバイル幅（`window.matchMedia?.("(max-width: 768px)")?.matches`）のときのみ動作させ、PC 幅（アクションボタン常時表示）では反応させない。
  - 誤爆を防ぐため、`event.target` が `input, button, a, select, textarea, .drag-handle`（チェックボックス、`≡` ハンドル、`📝 メモ` / `🖼 画像 (N)` バッジ、`…` ボタン、展開済み操作ボタン等）の配下にある場合は無視する。
  - それ以外のタイトル・余白タップで `openActionKey` をトグルして再描画する（右端 `…` ボタンも視覚的な目印＆アクセシビリティ用としてそのまま残す）。
- ※ グループ一覧の行タップは「グループを開く」操作に割り当てられているため、グループ行の操作メニューは従来どおり `…` ボタンを維持する。

### 2.2 グループ順序の同期バグ修正＆新規グループの先頭追加（項目 2・3）
- `html/js/storage/todoStore.js`:
  - `manifestMeta` に `reordered: boolean`（デフォルト `false`）を追加し、`init()` / `reloadFromStorage()` / `applyBootstrappedRepository()` で保持・復元する。
  - `createGroup()`:
    - `groups.push(record)` を **`groups.unshift(record)`** に変更し、全グループの `order` を `0..N-1` へ振り直して `storage.putGroups(groups)` で全件保存する（従来は `putGroup(record)` のみだった）。
    - `manifestMeta.dirty = true` とあわせて `manifestMeta.reordered = true` を立てる。
  - `reorderGroup()`:
    - `manifestMeta.dirty = true` とあわせて `manifestMeta.reordered = true` を立てる。
- `html/js/domain/merge.js`:
  - `mergeGroupsManifest(remoteData, localData, options)` に `preserveLocalOrder?: boolean` を追加する：
    - `preserveLocalOrder: true` の場合、既存のローカル並び順（`localData.groups`）をベースにマージし、衝突した新規グループはその位置のまま再採番、リモート側で新たに追加された未知のグループは末尾へ補完する（ローカルの並び替えを消さない）。
    - `preserveLocalOrder: false` の場合でも、新規ローカルグループ（`newGroupIds`）は先頭側（`unshift`）へ配置し、「新規グループは上」のルールと整合させる。
- `html/js/sync/syncEngine.js`:
  - Step 2 の `mergeGroupsManifest()` 呼び出しに `preserveLocalOrder: Boolean(manifestMeta.reordered)` を渡す。
  - Step 3-3 の `groups.json` Push 後 CAS チェックで、`latestManifest` に加えて **`await storage.getAllGroups()` の並び順（ID 列）** も Push した `manifestPayload.groups` と比較する。
    - Push 中にグループ並び替えや追加が割り込んだ場合は `manifestChangedMidPush = true`・`reordered: orderChangedMidPush` として `resyncRequested = true` を立て、順序変更を確実に取りこぼさず再 Push する。
    - 割り込みがなければ `dirty: false`, `reordered: false` へクリアする。

### 2.3 起動時白画面対策とオフラインキャッシュ状態の可視化（項目 4）
- すでに `main.js` は「IndexedDB から即描画 → 非同期で同期開始」であり同期待ちはしていないため、約 10 秒の完全白画面（HTML/CSS 描画前）は以下の要因を潰す：
  1. **`html/sw.js` のキャッシュヒット強化**:
     - `shouldHandleRequest()` で `scope` 末尾の `/` なし URL（例: `/pwa_todo_app`）も許容し、リダイレクト待ちによるキャッシュミスを防ぐ。
     - `navigate` およびサブリソース応答で現行 `CACHE_NAME` にヒットしなかった場合、即ネットワークへ行かず残存する他の `pwa-todo-app-v*` キャッシュも探してからフォールバックする。
  2. **`html/js/main.js` の SW 登録自己回復＋稼働状態の可視化**:
     - 初回起動が弱電波で `sw.js` の登録・プリキャッシュに失敗した場合に備え、`online` イベント時に `navigator.serviceWorker.controller` が未設定なら自動で `registerServiceWorker()` を再試行する。
     - `⚙` 設定モーダル下部にコンパクトな情報欄（例: `アプリ: v1.3.7 / オフラインキャッシュ: 有効（または未有効）`）を表示し、iPhone 実機で SW が実際に効いているか一目で確認できるようにする。
  3. **`html/js/storage/db.js` の `openDatabase()` タイムアウト＋リトライ**:
     - iOS WebKit のバックグラウンド復帰時に `indexedDB.open()` がロック待ちで遅延・停止する現象に備え、4 秒タイムアウト＋1 回自動リトライを入れる。

### 2.4 コンフリクト解決のコミットログ記録（項目 5）
- `html/js/storage/todoStore.js`:
  - グループレコードに `conflictResolved?: boolean` フラグを追加し、`resolveConflictSection()` で競合セクションを解決したときに `group.conflictResolved = true` を保存する。
- `html/js/sync/syncEngine.js`:
  - Step 3-2 の通常 Push 時、`group.conflictResolved` が `true` であればコミットメッセージを **`conflict: resolve ${group.file} (${group.name})`** とする（通常時は従来どおり `sync: update ...` / `sync: create ...`）。
  - `commitGroupSyncResult()` の `clearFlags` 時に `conflictResolved: false` もクリアする。
- `docs/spec_v_2_5.md`:
  - 6.3 節のコミットメッセージ規約に `競合解決反映：conflict: resolve tasks/{id}.md ({グループ名})` を追記し、改訂履歴へ記録する。

### 2.5 バージョン更新・テスト
- `html/js/main.js`（`APP_VERSION`）・`html/sw.js`（`CACHE_VERSION`）・`package.json`（`version`）を `"1.3.7"` に更新する。
- テスト追加・更新：
  - `tests/todoStore.test.js`: `createGroup()` がリスト先頭（index `0`）に追加され全グループの `order` が更新されること、`reorderGroup()` が `manifestMeta.reordered = true` を立てること、`resolveConflictSection()` が `conflictResolved = true` を立てることを検証。
  - `tests/merge.test.js`: `mergeGroupsManifest(..., { preserveLocalOrder: true })` でローカルの並び替え順序が維持されることを検証。
  - `tests/syncEngine.test.js`:
    - グループ並び替えがリモート更新と衝突しても失われず同期されること＋Push 中の並び替え割り込みも CAS で再 Push されることを検証。
    - `resolveConflictSection()` 後の Push コミットメッセージが `conflict: resolve tasks/...` になることを検証。
  - `tests/pwa.test.js`: 末尾スラッシュなし scope URL でも SW が処理できること・バージョン整合を検証。

---

## 3. 変更対象ファイル

| ファイル | 変更内容 |
| :--- | :--- |
| `html/js/ui/taskList.js` | モバイル幅でのタスク行・サブタスク行の任意場所タップによるメニュー開閉 |
| `html/js/storage/todoStore.js` | `createGroup()` の先頭追加（`unshift`＋全件 `order` 保存）、`manifestMeta.reordered` 管理、`resolveConflictSection()` の `conflictResolved` フラグ設定 |
| `html/js/domain/merge.js` | `mergeGroupsManifest()` に `preserveLocalOrder` 対応＆新規グループの先頭配置 |
| `html/js/sync/syncEngine.js` | Step 2 順序保持マージ、Step 3-2 `conflict: resolve` コミットメッセージ＆フラグクリア、Step 3-3 グループ順序 CAS 監視 |
| `html/js/storage/db.js` | `openDatabase()` に 4 秒タイムアウト＋1 回自動リトライを追加 |
| `html/sw.js` | 末尾スラッシュなし URL 対応、旧キャッシュフォールバック、`CACHE_VERSION` を `1.3.7` へ更新 |
| `html/index.html` / `html/css/app.css` / `html/js/ui/settingsModal.js` / `html/js/main.js` | 設定モーダルにアプリバージョン＆オフラインキャッシュ稼働状態表示、`online` 時の SW 再登録、`APP_VERSION` を `1.3.7` へ更新 |
| `docs/spec_v_2_5.md` | 6.3 節コミットメッセージ規約に `conflict: resolve` を追記 |
| `package.json` | `version` を `1.3.7` へ更新 |
| `tests/*.test.js` | グループ順序同期・先頭追加・競合解決コミットメッセージ・SW のテスト追加＆更新 |

---

## 4. 検証計画

1. **自動テスト (`npm test`)**: 新規追加テストを含む全テストがパスすること。
2. **実機検証（PC & iPhone PWA）**:
   - スマホでタスクのタイトル付近をタップしてメニューが開閉し、チェックボックス・`≡`・`📝 メモ`・`🖼 画像` を邪魔しないこと。
   - PC またはスマホでグループ順序を並び替えたあと、もう一方の端末へ同期して順序が一致すること。
   - 新規グループ作成時に一覧の一番上に追加されること。
   - `⚙` 設定モーダル下部に `v1.3.7 / オフラインキャッシュ: 有効` が表示され、機内モード・弱電波でも白画面で待たされず即起動すること。
   - 競合解決後の GitHub コミット履歴に `conflict: resolve tasks/...` が残ること。
