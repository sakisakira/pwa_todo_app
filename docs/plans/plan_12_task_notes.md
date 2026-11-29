# 追加計画 12: タスクメモ（Notes）機能の追加＆MS To Do 移行ツール対応（仕様 v2.5 / アプリ v1.1.0）

- 作成日時: 2026-11-29 19:13
- 対象仕様書: `docs/spec_v_2_4.md` → `docs/spec_v_2_5.md`（改訂）
- 関連計画書: `docs/plans/plan_11_ms_todo_migration_tool.md`
- 想定実装報告先: `docs/walkthroughs/walkthrough_12_task_notes.md`

---

## 1. 目的

Microsoft To Do からの実データ移行検証で 142 件のメモ付きタスクが存在したため、本移行の前に **タスクごとの複数行メモ（Notes）機能** をアプリ本体へ正式追加し、あわせて移行ツール（`tools/ms-todo-migrate/`）もメモを直接 Markdown へ出力するよう更新する。

これにより、MS To Do の既存メモを一切退避・手転記することなくそのまま本アプリへ移行でき、今後の日常運用でもタスクに補足情報や手順・URL 等を残せるようにする。

---

## 2. 設計方針・仕様変更（`docs/spec_v_2_5.md`）

### 2.1 Markdown 構文（厳格サブセット拡張）
タスク配下の 2 スペースインデント＋引用記法（`  > `）を正式なタスクメモ構文として採用する：

```markdown
- [ ] 冷蔵庫の掃除 `due:2026-11-25`
  > まず電源を切って霜取りする
  >
  > 拭いた後は 30 分乾燥させる
  - [x] 賞味期限切れをチェック
  - ![メモ画像](../assets/20261126_a1b2c3.jpg)
```

- **パースルール**:
  - タスク配下で `/^  >(?: (.*))?$/` にマッチする行をメモ行として収集し、改行 `"\n"` で結合して `task.note`（`string`、未設定時は `""`）とする。
  - 空行のメモは `  >`（末尾空白なし）または `  > ` として段落区切りを保持する。
  - タスク配下におけるメモ（`  > `）・サブタスク（`  - [ ]`）・添付画像（`  - ![...]`）は、手編集時の寛容性のため順不同でパース可能とする。
- **シリアライズルール**:
  - `\r\n` を `\n` に統一し、前後空白のみのメモは `""` として出力しない（既存のメモなしタスクと 100% 後方互換）。
  - 非空メモは各行を `  > ${line}`（空行は末尾空白なしの `  >`）として、**タスク行 → メモ → サブタスク → 添付画像** の順で出力する。
- **既存機能との自動連動**:
  - コンフリクトマージ（`merge.js`）、アーカイブ（`archive/{id}_{year}.md`）、グループ間移動は既存の `serializeTask` / `parseTaskDocument` 経由のため自動対応する。
  - **繰り返しタスクの完了分裂（`recurrence.js`）**: サブタスクや添付画像と同様、次回生成タスク（および今回完了分）の双方へ `note` を引き継ぐ。

### 2.2 アプリ UI（一覧の密度を落とさない表示）
- **タスク一覧（`taskList.js`）**:
  - メモを持つタスクのメタ行にクリック可能な **`📝 メモ`** ボタンバッジを表示。
  - タップするとカード内にメモ本文ボックス（`textContent`＋`white-space: pre-wrap`、XSS 安全）を展開／折りたたみ表示する。
- **編集モーダル（`#task-edit-dialog`）**:
  - 複数行 `<textarea id="task-edit-note" rows="4">` を追加し、メモの閲覧・追記・編集・削除（空にして保存）を行えるようにする。

### 2.3 MS To Do 移行ツール更新（`tools/ms-todo-migrate/`）
- `converter.js` で `extractNoteText(rawTask?.body)` の結果をそのまま `taskObj.note` へ格納し、`tasks/*.md` および `archive/*.md` へ `  > ` 形式で直接出力する。
- `migration_report.md` からは退避用の全文ダンプを外し、「移行したタスクメモ数（Markdown へ反映済み）」のサマリー表示へ切り替える。

### 2.4 PWA バージョン更新
- 機能追加および Service Worker キャッシュ更新のため、`APP_VERSION`（`html/js/main.js`）および `CACHE_VERSION`（`html/sw.js`）を **`1.1.0`** へ引き上げる。

---

## 3. 作成・更新ファイル一覧

### 新規作成（1 ファイル）

| ファイルパス | 役割 |
|---|---|
| `docs/spec_v_2_5.md` | タスクメモ仕様（4, 5.1, 5.3, 5.4 節・改訂履歴）を反映した最新仕様書 |

### 更新（14 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/js/domain/markdown.js` | `task.note` のパース（`  > `）・シリアライズ・正規化を追加 |
| `html/js/domain/recurrence.js` | `splitRecurringTaskOnComplete()` で `note` を完了分・次回分へ引き継ぐ |
| `html/js/storage/todoStore.js` | `addTask` / `updateTask` に `note` フィールド対応を追加 |
| `html/index.html` | `#task-edit-dialog` にメモ用 `<textarea id="task-edit-note">` を追加 |
| `html/js/ui/taskList.js` | `📝 メモ` 展開ボタン・カード内メモ表示ボックス・編集モーダルとの双方向連携を追加 |
| `html/css/app.css` | `.meta-note-btn`, `.task-note-box`, `.task-note-textarea` のスタイルを追加 |
| `html/js/main.js` | `APP_VERSION = "1.1.0"` 更新 |
| `html/sw.js` | `CACHE_VERSION = "1.1.0"` 更新 |
| `tools/ms-todo-migrate/converter.js` | MS To Do の `body.content` を `taskObj.note` へ直接マッピングし、レポート表記を更新 |
| `FUTURE_PLANS.md` | 「タスクメモ（Notes）機能の追加」を実施済みとして整理 |
| `tests/markdown.test.js` | 複数行・空行・記号・絵文字メモのラウンドトリップおよび混在順パーステストを追加 |
| `tests/recurrence.test.js` | 繰り返しタスク分裂時の `note` 引き継ぎテストを追加 |
| `tests/todoStore.test.js` | メモの追加・編集・クリア・グループ移動・アーカイブ出力テストを追加 |
| `tests/msTodoMigrate.test.js` | MS To Do メモが `tasks/*.md` / `archive/*.md` へ `  > ` 形式で直接出力され警告 0 件でパースできる検証へ更新 |

---

## 4. 検証方法

1. **自動テスト（`npm test`）**:
   - 既存 75 テスト＋新規メモ関連テストが全件パスすること。
   - `tests/pwa.test.js` により `APP_VERSION === CACHE_VERSION === "1.1.0"`・プリキャッシュ網羅性・`innerHTML` 不使用が引き続きパスすること。
2. **手元実データでの再変換＆実機確認**:
   - 既に取得済みの `tmp/ms_todo_dump.json` に対して `node tools/ms-todo-migrate/convert_to_app_format.mjs` を再実行し、142 件のメモが `tasks/*.md` / `archive/*.md` に `  > ` 形式で綺麗に入っていることを確認。
   - ブラウザでタスク編集モーダルからメモ作成・編集、一覧での `📝 メモ` タップ展開／折りたたみ、GitHub 同期後の Markdown 表示を確認。

---

## 5. 完了条件

- 新規 1 ファイル・更新 14 ファイルが計画通りに実装され、`npm test` が全件パスすること。
- 外部依存ゼロ・CSP 変更ゼロ・`innerHTML` 不使用・既存 Markdown 後方互換が維持されていること。
- 実装結果を `docs/walkthroughs/walkthrough_12_task_notes.md` に記録すること。
