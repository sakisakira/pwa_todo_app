# Phase 3 実装報告書: ローカル永続化（IndexedDB）＆基本 ToDo UI（Local-First MVP）

- 作成日時: 2026-11-28 15:17
- 最終更新日時: 2026-11-28 15:39（実画面レビューを反映：スマホ 2 画面切替、PC サイドバー改善、グループ作成 ID プレビュー）
- 関連計画: `docs/plans/plan_03_local_ui.md`（ロードマップ: `docs/plans/plan_00_overall_phases.md` Phase 3）
- 対象仕様書: `docs/spec_v_2_4.md`（3, 4, 5.1, 6.1）
- 関連レビュー履歴:
  - `docs/review_histories/review_04_markdown_parse_warnings.md`
  - `docs/review_histories/review_05_mobile_view_and_group_ux.md`

---

## 1. 変更の意図と要点

- **IndexedDB 4 ストア基盤と DI によるテスト分離 (`html/js/storage/db.js`)**:
  - 仕様書 6.1 節に従い、`groups`, `assets`, `archiveQueue`, `syncMeta` の 4 オブジェクトストアを持つ IndexedDB ラッパー（`createIndexedDbAdapter`）を実装した。
  - 同じインターフェースのインメモリアダプタ（`createMemoryStorageAdapter`、`structuredClone` で値分離）を併設し、ディスクに一切ファイルを作らず Node.js で業務ロジックをテストできるようにした。
- **Markdown を正とするローカル状態管理 (`html/js/storage/todoStore.js`)**:
  - 初回起動時は `0001_inbox`（`# インボックス\n\n`）を自動生成し、再ロード時は選択中グループを含めて IndexedDB から復元する。
  - グループ作成（4 桁ゼロ埋め採番）、名称変更（Markdown 先頭の `# グループ名` も連動更新）、並び替え、削除（最後の 1 グループ保護＋削除済み ID 記録）を実装。
  - タスク・サブタスクの追加・編集・完了切替・並び替え・削除、および**タスクのグループ間移動**（サブタスク・画像リンクごと移動し、移動元・移動先の両グループを単一トランザクションで更新して双方へ `dirty: true` を設定）を実装。
- **安全な基本 ToDo UI (`groupSidebar.js`, `taskList.js`, `index.html`, `app.css`, `main.js`)**:
  - XSS 対策として `innerHTML` を一切使わず、`document.createElement` と `textContent` / `value` で構築。インラインスタイルも避けて厳格な CSP を維持した。
  - 並び替えは専用ドラッグハンドル（`≡`）を掴んだときだけ `draggable` を有効化する方式と、上下移動ボタン（`↑` / `↓`）を併用し、モバイルでの縦スクロール誤爆を防止。
  - グループヘッダーに `ID: 0001_inbox` を常時表示し、期限切れ未完了タスクの赤強調、完了タスクの取り消し線＋グレー残留、`doc.warnings` 検知時の上部警告バナー表示を組み込んだ。
  - モーダル操作（グループ作成／名称変更、タスク編集、グループ移動）は外部ライブラリ不要の標準 `<dialog>` を採用。

---

## 2. 作成・更新ファイル一覧

### 新規作成（5 ファイル）
- `html/js/storage/db.js`: IndexedDB 4 ストアアダプタおよびテスト用インメモリアダプタ
- `html/js/storage/todoStore.js`: ローカル状態管理・グループ／タスク／サブタスク操作ロジック
- `html/js/ui/groupSidebar.js`: グループ一覧、作成／名称変更モーダル、並び替え、削除 UI
- `html/js/ui/taskList.js`: タスク追加フォーム、タスク・サブタスク操作、編集／移動モーダル、パース警告バナー UI
- `tests/todoStore.test.js`: 初期化・リロード復元・CRUD・グループ間移動・警告伝播の単体テスト（5 件）

### 更新（3 ファイル）
- `html/index.html`: タスク追加フォームおよび 3 つのネイティブ `<dialog>` モーダル骨格を追加
- `html/css/app.css`: グループ一覧、タスクカード、サブタスク、期限切れ強調、ドラッグハンドル、モーダル、トーストのスタイルを追加
- `html/js/main.js`: IndexedDB アダプタ・`todoStore`・UI コンポーネントを結線し、エラー時のトースト通知および未同期件数バッジ更新を追加

---

## 3. 検証結果

- コマンド: `npm test`（`node --test`、Node.js `v24.13.0`）
  - 結果: **32 passed / 0 failed**（既存 27 件＋新規 `todoStore.test.js` 5 件）
- コマンド: `git status --short`
  - 計画通りのファイルのみ変更・追加されており、一時ファイルの混入なし。

---

## 4. 次のステップ

- ユーザーの手元ブラウザでの動作確認・フィードバック対応。
- 問題なければ Phase 4（繰り返しタスク UI・完了時分裂＆Undo トースト・未来タスク折りたたみ・2 段階アーカイブ）の実装計画（`docs/plans/plan_04_recurrence_archive.md`）を作成する。
