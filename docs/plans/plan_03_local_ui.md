# Phase 3 実装計画: ローカル永続化（IndexedDB）＆基本 ToDo UI（Local-First MVP）

- 作成日時: 2026-11-28 14:59
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 3）
- 対象仕様書: `docs/spec_v_2_4.md`（3, 4, 5.1, 6.1）
- 関連レビュー履歴: `docs/review_histories/review_04_markdown_parse_warnings.md`（パース警告の画面表示）
- 想定実装報告先: `docs/walkthroughs/walkthrough_03_local_ui.md`

---

## 1. 目的

ネットワークや GitHub 設定がまだない状態でも、ブラウザ単体で日常的なタスク管理（グループ管理、タスク・サブタスクの追加・編集・削除・完了切替・期限設定・グループ間移動・順序入れ替え）が行え、リロード後も IndexedDB から状態が復元される **Local-First MVP** を完成させる。

※繰り返し UI・未来タスク折りたたみ・アーカイブ整理ボタンは Phase 4、画像添付は Phase 5 で追加するため、Phase 3 では基本操作とデータ永続化に集中して変更量を抑える。

---

## 2. 設計方針

1. **IndexedDB 4 ストア構造を仕様書 6.1 節通りに初期定義**
   - DB 名 `wpa-todo-app`（version 1）に、`groups`, `assets`, `archiveQueue`, `syncMeta` の 4 オブジェクトストアを作成する（`assets` と `archiveQueue` は Phase 4 / 5 以降で本格利用）。
2. **ストレージ抽象化（DI）による単体テスト可能設計**
   - IndexedDB アクセス層（`db.js`）と同じインターフェースを持つ軽量インメモリアダプタを用意し、状態管理・業務ロジック（`todoStore.js`）を Node.js の `node --test` で完全に単体テストできるようにする。
3. **Markdown を正（Single Source of Truth）とする永続化**
   - 各グループのタスク変更時は `domain/markdown.js` 経由で Markdown 文字列へシリアライズして `groups` ストアへ保存し、`dirty: true` を立てる。
   - タスクのグループ間移動時は仕様書 5.1 節に従い、移動元・移動先の**両グループを同時に更新し双方に `dirty: true` を立てる**。
4. **モバイル誤爆防止と XSS 対策**
   - 並び替えは専用ドラッグハンドル（`≡`）起点のドラッグ＆ドロップと、上下移動ボタン（`↑` / `↓`）を併用する（仕様書 5.1 節）。
   - すべてのユーザー入力文字列は `textContent` / `value` 経由で描画し、`innerHTML` は使用しない（CSP と合わせた二層防御）。
5. **Markdown パース警告の表示（review_04 反映）**
   - 選択中グループの `parseTaskDocument()` が `warnings` を返した場合、画面上部の警告バナー領域に該当行番号と件数を通知する。

---

## 3. 作成・更新ファイル一覧

### 新規作成（5 ファイル）

| ファイルパス | 役割 |
|---|---|
| `html/js/storage/db.js` | IndexedDB 4 ストア（`groups`, `assets`, `archiveQueue`, `syncMeta`）の Promise ラッパー、およびテスト用 `createMemoryStorageAdapter()` |
| `html/js/storage/todoStore.js` | アプリ全体のローカル状態管理・初回初期化（`0001_inbox`）・グループ／タスク／サブタスク CRUD・移動・並び替え・変更購読 |
| `html/js/ui/groupSidebar.js` | グループ一覧描画、選択切替、作成・名称変更・並び替え（`≡` / `↑↓`）・削除、ヘッダーへのグループ名＆ID 表示 |
| `html/js/ui/taskList.js` | タスク追加フォーム、タスク・サブタスク一覧描画、完了切替、編集、期限日設定＆期限切れ強調、グループ移動、順序入れ替え（`≡` / `↑↓`）、パース警告バナー描画 |
| `tests/todoStore.test.js` | `todoStore.js` の単体テスト（初期化、グループ CRUD、タスク／サブタスク CRUD、グループ間移動の両側 `dirty`、並び替え、リロード復元） |

### 更新（3 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/index.html` | タスク追加フォーム領域、グループ作成／編集・タスク編集／移動用のネイティブ `<dialog>` モーダル骨格を追加 |
| `html/css/app.css` | グループ一覧、タスクカード、サブタスク、完了取り消し線、期限切れ赤強調、ドラッグハンドル `≡`、モーダル／フォームのスタイルを追加 |
| `html/js/main.js` | `db.js` → `todoStore.js` → `groupSidebar.js` / `taskList.js` を初期化・結線し、未同期件数に応じたステータス表示を更新 |

---

## 4. データモデル・操作詳細

### 4.1 IndexedDB レコード構造（`html/js/storage/db.js`）
- `groups` ストア（`keyPath: "id"`）:
  ```js
  {
    id: "0001_inbox",
    name: "インボックス",
    file: "tasks/0001_inbox.md",
    order: 0,
    markdown: "# インボックス\n\n",
    sha: null,
    dirty: false,
    isNew: false,
    renamed: false,
    updatedAt: "2026-11-28T15:00:00.000Z"
  }
  ```
- `syncMeta` ストア（`keyPath: "key"`）:
  - `key: "manifest"` → `{ nextId: 2, sha: null, dirty: false, deletedGroupIds: [] }`
  - `key: "uiState"` → `{ selectedGroupId: "0001_inbox" }`
- `assets` ストア（`keyPath: "filename"`）: Phase 5 向けにストアのみ先行作成
- `archiveQueue` ストア（`keyPath: "id", autoIncrement: true`）: Phase 4 向けにストアのみ先行作成

### 4.2 主なストア操作（`html/js/storage/todoStore.js`）
- **初期化**: `groups` ストアが空のときは `createInitialGroupsData()`（`0001_inbox` / `# インボックス\n\n`）を自動投入して表示可能にする。
- **グループ操作**:
  - `createGroup(name, slug)` / `renameGroup(groupId, newName)` / `reorderGroup(fromIndex, toIndex)` / `deleteGroup(groupId)`
  - 最後の 1 グループは誤操作防止のため削除不可とする。
  - `renameGroup` 時は `groups` レコードの `name` だけでなく、該当 Markdown 先頭の `# グループ名` も同時に更新する。
- **タスク操作**:
  - `addTask(groupId, { title, due })`
  - `updateTask(groupId, sectionIndex, taskIndex, { title, due })`
  - `toggleTask(groupId, sectionIndex, taskIndex)`
  - `deleteTask(groupId, sectionIndex, taskIndex)`
  - `reorderTask(groupId, sectionIndex, fromIndex, toIndex)`
  - `moveTaskToGroup(fromGroupId, sectionIndex, taskIndex, toGroupId)`（サブタスク・画像リンクごと移動し、移動元・移動先の両方に `dirty: true`）
- **サブタスク操作**:
  - `addSubtask` / `updateSubtask` / `toggleSubtask` / `deleteSubtask` / `reorderSubtask`

### 4.3 UI 操作仕様（PC・スマホ共通）
- **グループヘッダー**: 選択中グループ名と `ID: 0001_inbox` を常時表示。
- **タスク追加**: メイン上部にシンプルな入力欄（タイトル＋任意の期限日ピッカー＋追加ボタン）を常設し、Enter キーで即追加可能。
- **タスク表示**:
  - 完了済みタスクは取り消し線＋グレー表示でその場に残留（仕様書 5.3 節の 1 段階目）。
  - 期限が今日（端末ローカル日付 `YYYY-MM-DD`）より前の未完了タスクは赤字・警告枠で強調表示。
  - 専用ハンドル `≡` でのドラッグ＆ドロップ（ハンドルを掴んだときのみ `draggable` を有効化し、スマホ縦スクロール誤爆を防止）＋ `↑` / `↓` ボタンでの 1 つ移動を併用。
  - タスク編集・グループ移動・グループ作成/名称変更はブラウザ標準の `<dialog>` モーダルで実装（外部ライブラリ不要・Escape キーで閉じられる）。

---

## 5. 検証方法

1. **自動テスト（`npm test`）**:
   - 既存 27 件に加え、`tests/todoStore.test.js` で以下を検証する:
     - 空ストレージからの初期 `0001_inbox` 自動生成と再ロード復元
     - グループの作成（4 桁採番）・名称変更（Markdown 見出し連動）・並び替え・削除（最後の 1 件削除拒否）
     - タスク／サブタスクの追加・編集・完了切替・削除・並び替え
     - タスクのグループ間移動でサブタスク・画像リンクが維持され、移動元・移動先の両グループが `dirty: true` になること
     - `index.html` の CSP・外部 CDN 非参照が引き続き守られていること
2. **ブラウザ動作確認（実画面）**:
   - 実装後に `html/` をローカル静的サーバーで配信し、PC／モバイル幅での表示、リロード後の IndexedDB 復元、期限切れ強調、グループ移動、並び替え、CSP エラーなしを確認する。

---

## 6. 完了条件

- 新規 5 ファイル・更新 3 ファイルが計画通りに実装され、`npm test` が全件パスすること。
- 外部依存ゼロ・CSP 違反ゼロ・`innerHTML` 不使用が維持されていること。
- 実装結果・意図を `docs/walkthroughs/walkthrough_03_local_ui.md` に記録すること。
