# Phase 4 実装計画: 繰り返しタスク UI・未来タスク折りたたみ・2段階アーカイブ

- 作成日時: 2026-11-28 17:04
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 4）
- 対象仕様書: `docs/spec_v_2_4.md`（5.3, 5.4, 6.1, 6.4）
- 想定実装報告先: `docs/walkthroughs/walkthrough_04_recurrence_archive.md`

---

## 1. 目的

Phase 2 で実装済みの繰り返し計算ロジック（`domain/recurrence.js`）および Phase 3 で用意済みの `archiveQueue` ストアを活用し、日常運用で重要な以下 4 点をローカル完結で仕上げる。

1. タスクへの繰り返しルール設定 UI（スケジュール基準・完了日基準 `after-Nd`）
2. 繰り返しタスク完了チェック時の即時分裂処理と 5 秒間の Undo トースト
3. 未来期限タスクの自動折りたたみ（`▶ 今後の予定（N件）`）と事前表示日数に応じた自動浮上
4. 2 段階アーカイブ（「完了済みを整理」ボタンによる `archiveQueue` への退避とアクティブリストからの除去）
5. （小修正）Chrome DevTools で出ていた `apple-mobile-web-app-capable` 非推奨警告の解消

---

## 2. 設計方針

1. **既存モジュールへの最小変更（新規ファイルなし）**
   - 繰り返し計算・未来判定は既存の `domain/recurrence.js`、アーカイブ出力は `domain/markdown.js` の `serializeTask()` と `domain/groups.js` の `buildArchiveFilePath()` をそのまま再利用する。
2. **折りたたみ表示でも元インデックスを壊さない描画**
   - `main` セクションの配列順は Markdown の記載順のまま維持し、描画時のみ `{ task, taskIndex }` ペアで「通常リスト」と「今後の予定（未来タスク）」へ振り分ける。
   - HTML 標準の `<details>` / `<summary>` を使い、グループごとの開閉状態を UI 側メモリで保持する（未来タスクを操作しても勝手に閉じない）。
3. **Undo の安全性**
   - 繰り返しタスク完了チェック時の分裂直前に元グループの `markdown` スナップショットを返し、5 秒以内の「元に戻す」押下でそのまま復元できるようにする（他の編集が挟まっていた場合の上書き事故を防ぐため、復元時の現在 Markdown が分裂直後のものと一致するか検証する）。
4. **未同期件数（`dirtyCount`）の正確化**
   - `archiveQueue` に積まれた未送信アイテム件数も `dirtyCount` に合算し、仕様書 6.4 節の「未同期 (N)」表示および Phase 7 の同期判定にそのまま繋がるようにする。

---

## 3. 更新ファイル一覧（計 6 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/index.html` | `<meta name="mobile-web-app-capable" content="yes">` を追加。グループヘッダーに「完了済みを整理」ボタン領域、タスク編集モーダルに繰り返しルール選択 UI（`daily`/`weekly`/`monthly`/`yearly`/`after-Nd`＋日数入力）を追加 |
| `html/css/app.css` | 未来タスク折りたたみ（`<details>`）、事前表示日数セレクト、アーカイブ整理ボタン、アクションボタン付きトースト、繰り返し入力欄のスタイルを追加 |
| `html/js/storage/todoStore.js` | `repeat` の保存対応、繰り返し完了時の分裂＆Undo 復元、`lookaheadDays` の永続化、`archiveCompletedTasks()`（`archiveQueue` 投入＋完了タスク除去）、`archiveQueue` 件数の状態反映 |
| `html/js/ui/taskList.js` | 繰り返し設定モーダル制御、チェック時の分裂＆5 秒 Undo トースト表示、未来タスクの折りたたみ＆自動浮上表示、事前表示日数切替、「完了済みを整理」ボタン制御 |
| `html/js/main.js` | `showToast()` にアクションボタン（`actionLabel` / `onAction`）対応を追加し、`taskList` へ渡す |
| `tests/todoStore.test.js` | 繰り返しタスク設定・完了時分裂＆Undo（別編集後の Undo 誤爆防止含む）・`lookaheadDays` 永続化・2 段階アーカイブ（`archiveQueue` 内容・元タスク除去・`dirtyCount`）の単体テストを追加 |

---

## 4. 機能詳細仕様

### 4.1 繰り返しルール設定 UI
- タスク編集モーダルに「繰り返し」セレクトを追加：
  - `なし` / `毎日 (daily)` / `毎週 (weekly)` / `毎月 (monthly)` / `毎年 (yearly)` / `完了から N 日後 (after-Nd)`
- `after-Nd` 選択時のみ、正の整数を入力する日数入力欄（デフォルト `30`、`min="1"`）を表示する。

### 4.2 完了チェック時の即時分裂＆Undo トースト
- `store.toggleTask(groupId, sectionIndex, taskIndex, completedDate)`:
  - 対象タスクが未完了 かつ 有効な `repeat` を持つ場合、`splitRecurringTaskOnComplete(task, completedDate)` を実行。
  - 元位置のタスクを `[completedTask, nextTask]` の 2 つへ置き換えて保存し、以下を返す：
    ```js
    {
      split: true,
      nextDue: "2026-12-28",
      previousMarkdown: "...",
      afterMarkdown: "..."
    }
    ```
  - UI 側で 5 秒間（5000ms）のトースト「完了しました（次回: 12/28）［元に戻す］」を表示する。
  - 「元に戻す」押下時は `store.undoTaskChange(groupId, previousMarkdown, afterMarkdown)` を呼び、現在 Markdown が `afterMarkdown` と一致する場合のみ `previousMarkdown` へ安全に巻き戻す。

### 4.3 未来タスクの折りたたみ＆事前表示日数
- `main` セクションのタスクを `isFutureTask(task, today, lookaheadDays)` で分類する（競合セクション `conflict` のタスクは気づきやすくするため折りたたまない）。
- 未来タスクが 1 件以上ある場合、タスクリスト下部に `<details>` で `今後の予定（N件）` を表示する。
- 折りたたみヘッダー横に軽量な「事前表示」セレクト（`当日` / `1日前` / `3日前` / `7日前`）を配置し、`syncMeta("uiState")` へ永続化する。
- 未来タスク内の各カードも、チェック・編集・サブタスク・移動・削除が通常タスクと同様に操作可能（チェックして完了になれば即座に通常リストへ移る）。

### 4.4 2 段階アーカイブ
- グループヘッダー右側に「完了済みを整理 (N)」ボタンを配置（現在グループ内の完了済みタスク数 `N === 0` のときは非表示または無効化）。
- クリック時、`store.archiveCompletedTasks(groupId, year)` を実行：
  1. 対象グループの全セクションから `completed === true` のタスク（紐づくサブタスク・画像リンク含む）を抽出し、`serializeTask()` で連結したブロックを生成。
  2. `storage.enqueueArchive({ groupId, archiveFile: buildArchiveFilePath(groupId, year), year, markdownBlock, taskCount, createdAt })` で `archiveQueue` ストアへ追加。
  3. 元のグループ Markdown から完了済みタスクを除去し、`dirty: true` で保存。
  4. トーストで「N 件の完了タスクをアーカイブ待ちへ移動しました」と通知。

### 4.5 Chrome 警告の解消
- `html/index.html` の `<head>` に `<meta name="mobile-web-app-capable" content="yes">` を追加する（`tests/smoke.test.js` でも存在確認できるようにしてもよい）。

---

## 5. 検証方法

1. **自動テスト（`npm test`）**:
   - 既存 32 件に加え、以下の新規ケースがすべてパスすることを確認する：
     - 繰り返しタスク完了チェック時に「完了今回分（`repeat: null`）」＋「次回分（次回 `due`・サブタスク全リセット・画像引き継ぎ）」へ分裂すること
     - Undo 実行で分裂前へ復元でき、別編集が挟まった後の Undo は安全に無視されること
     - `lookaheadDays` が再ロード後も復元されること
     - `archiveCompletedTasks()` で完了済みタスクのみが `archive/{id}_{year}.md` 宛の `archiveQueue` へ積まれ、未完了タスクは残り、`dirtyCount` にキュー件数が含まれること
2. **ブラウザ実画面確認**:
   - Chrome DevTools Console から `apple-mobile-web-app-capable` 警告が消えていること。
   - 繰り返しタスクのチェック → 即時分裂 → 未来折りたたみへの格納 → 5 秒以内の「元に戻す」が動作すること。
   - 完了済みタスクを「完了済みを整理」ボタンで整理し、DevTools の IndexedDB `archiveQueue` ストアへ正しく積まれること。

---

## 6. 完了条件

- 上記 6 ファイルが計画通りに更新され、`npm test` が全件パスすること。
- 外部依存ゼロ・CSP 違反ゼロ・`innerHTML` 不使用が維持されていること。
- 実装結果を `docs/walkthroughs/walkthrough_04_recurrence_archive.md` に記録すること。
