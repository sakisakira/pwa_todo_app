# 追加実装報告 12: タスクメモ（Notes）機能の追加＆MS To Do 移行ツール対応（仕様 v2.5 / アプリ v1.1.0）

- 作成日時: 2026-11-29 19:21
- 対応計画書: `docs/plans/plan_12_task_notes.md`
- 対象仕様書: `docs/spec_v_2_5.md`（`spec_v_2_4.md` より改訂）

---

## 1. 実装サマリー

タスクごとの複数行メモ（Notes）機能をアプリ本体へ正式追加（仕様 v2.5 / アプリ v1.1.0）し、あわせて Microsoft To Do 移行ツールもメモをそのまま `tasks/*.md` / `archive/*.md` へ出力するよう更新しました。

### 主な変更点

| 種別 | ファイルパス | 内容 |
|---|---|---|
| 新規 | `docs/spec_v_2_5.md` | 4 節に `  > メモ内容` 構文を追加、5.1 / 5.3 / 5.4 節・改訂履歴へメモ編集・移動・アーカイブ・繰り返し引き継ぎ仕様を反映 |
| 更新 | `html/js/domain/markdown.js` | `normalizeTaskNote()` 追加。タスク配下の `  > ` 行を複数行メモ（`task.note`、空行は `  >`）としてパース＆シリアライズ。手編集時の子要素順序は順不同で許容し、出力は「タスク行 → メモ → サブタスク → 添付画像」に統一 |
| 更新 | `html/js/domain/recurrence.js` | `splitRecurringTaskOnComplete()` で完了分・次回生成分の双方へ `note` を引き継ぐよう更新 |
| 更新 | `html/js/storage/todoStore.js` | `addTask` / `updateTask` に `note` フィールド対応を追加（移動・アーカイブ・同期は `markdown.js` 経由で自動連動） |
| 更新 | `html/index.html` | `#task-edit-dialog` に複数行 `<textarea id="task-edit-note" rows="4">` を追加 |
| 更新 | `html/js/ui/taskList.js` | メモを持つタスクのメタ行に **`📝 メモ`** 展開ボタンを表示し、タップでカード内にメモ本文（`textContent` + `pre-wrap`）を展開／折りたたみ。編集モーダルとの双方向連携を追加 |
| 更新 | `html/css/app.css` | `.meta-note-btn`, `.task-note-box`, `.task-note-textarea` およびモバイル余白調整を追加 |
| 更新 | `html/js/main.js` / `html/sw.js` | `APP_VERSION` / `CACHE_VERSION` を **`1.1.0`** へ更新（Service Worker 更新通知バナーで既存環境から安全に更新可能） |
| 更新 | `tools/ms-todo-migrate/converter.js` / `convert_to_app_format.mjs` | MS To Do の `body.content` をそのまま `taskObj.note` へ出力し、`migration_report.md` を移行済みメモ件数サマリーへ更新 |
| 更新 | `FUTURE_PLANS.md` | タスクメモ項目を実施済みとして整理 |
| 更新 | `tests/{markdown,recurrence,todoStore,msTodoMigrate}.test.js` | 複数行・空行・絵文字メモのラウンドトリップ、繰り返し分裂時引き継ぎ、ストア CRUD・移動・アーカイブ・クリア、MS To Do 直接出力のテストを追加 |

---

## 2. 検証結果

- `npm test`: **78 passed / 0 failed**（既存 75 件＋新規 3 件すべてパス）
- 確認事項:
  - 既存のメモなし Markdown とは 100% 後方互換（メモ空時は `  > ` 行を一切出力しない）
  - `APP_VERSION === CACHE_VERSION === "1.1.0"`、Service Worker プリキャッシュ網羅性、自作 JS 全体の `innerHTML` / `eval` 不使用を自動テストで確認済み

---

## 3. 移行データの再変換手順

すでに取得済みの `tmp/ms_todo_dump.json` から、以下のコマンドだけで 142 件のメモを含めた最新形式へオフライン再変換できます：

```powershell
node tools/ms-todo-migrate/convert_to_app_format.mjs --in tmp/ms_todo_dump.json --out tmp/ms_todo_converted
```
