# Phase 4 実装報告書: 繰り返しタスク UI・未来タスク折りたたみ・2段階アーカイブ

- 作成日時: 2026-11-28 17:20
- 関連計画: `docs/plans/plan_04_recurrence_archive.md`（ロードマップ: `docs/plans/plan_00_overall_phases.md` Phase 4）
- 対象仕様書: `docs/spec_v_2_4.md`（5.3, 5.4, 6.1, 6.3, 6.4）
- 関連レビュー履歴: `docs/review_histories/review_06_commit_message_format.md`

---

## 1. 変更の意図と要点

- **繰り返しルール設定 UI と即時分裂・安全 Undo**:
  - タスク編集モーダルへ繰り返しルール選択（`daily` / `weekly` / `monthly` / `yearly` / `after-Nd`＋日数入力）を追加。
  - `todoStore.toggleTask()` で未完了の繰り返しタスクをチェックした瞬間に `splitRecurringTaskOnComplete()` を実行し、完了した今回分（`repeat` 解除）と次回分（次回期限・サブタスク未完了リセット・画像リンク継承）へ分裂させる。
  - UI の `showToast()` をアクションボタン対応へ拡張し、5 秒間「完了しました（次回: MM/DD）［元に戻す］」を表示。`undoTaskChange()` は直前スナップショットと現在の Markdown が一致するときのみ巻き戻すため、別編集後の上書き事故を防げる。
- **未来タスクの自動折りたたみ＆事前表示日数**:
  - `main` セクションのタスクを描画時のみ `isFutureTask(task, today, lookaheadDays)` で分類し、未来タスクを HTML 標準 `<details>`（`今後の予定（N件）`）へ格納。
  - 元の `taskIndex` を保持して描画することで、折りたたみ内から直接チェック・編集・並び替え・移動しても整合性を保つ。
  - 事前表示日数（当日／1日前／3日前／7日前）は `syncMeta("uiState")` に永続化され、対象日に達すると自動的にメインリストへ浮上する。
- **2 段階アーカイブ（`archiveQueue` 投入）**:
  - グループヘッダーに「完了済みを整理 (N)」ボタンを追加（完了タスクが 1 件以上あるとき表示）。
  - 押下時に完了済みタスク（サブタスク・画像リンク含む）を `archive/{id}_{year}.md` 宛てのレコード（案 B のコミットメッセージ用に `groupName` も保持）として IndexedDB の `archiveQueue` ストアへ投入し、アクティブリストから除去。
  - `dirtyCount` に `pendingArchiveCount` を合算し、ヘッダーの「未同期 (N)」表示に反映した。
- **Chrome 非推奨警告の解消**:
  - `html/index.html` へ `<meta name="mobile-web-app-capable" content="yes">` を併記し、DevTools の警告を解消した。

---

## 2. 更新ファイル一覧

- `html/index.html`: `mobile-web-app-capable` メタ追加、グループヘッダーのアーカイブボタン追加、タスク編集モーダルに繰り返し設定 UI 追加
- `html/css/app.css`: 未来タスク折りたたみ（`<details>`）、事前表示セレクト、アーカイブボタン、アクション付きトースト、繰り返し日数入力のスタイル追加
- `html/js/storage/todoStore.js`: `repeat` 保存対応、`toggleTask` 即時分裂、`undoTaskChange`、`setLookaheadDays`、`archiveCompletedTasks`、`pendingArchiveCount` 合算を追加
- `html/js/ui/taskList.js`: 繰り返し編集制御、チェック時分裂＆5 秒 Undo トースト、未来タスク折りたたみ＆事前表示日数切替、アーカイブボタン処理を追加
- `html/js/main.js`: `showToast()` にアクションボタン対応を追加、`APP_VERSION = "0.4.0"` 更新
- `tests/todoStore.test.js`: 繰り返し分裂＆Undo（別編集後の拒否含む）、`lookaheadDays` 永続化、`archiveCompletedTasks`＋`archiveQueue`＋`dirtyCount` の 3 テストを追加
- `tests/smoke.test.js`: `mobile-web-app-capable` メタタグの検証を追加

---

## 3. 検証結果

- コマンド: `npm test`（`node --test`、Node.js `v24.13.0`）
  - 結果: **35 passed / 0 failed**（既存 32 件＋新規 3 件）
- コマンド: `git status --short`
  - 計画通りのファイルのみ変更されており、一時ファイルの混入なし。

---

## 4. 次のステップ

- ユーザーの手元ブラウザでの動作確認・コードレビュー。
- 問題なければ Phase 5（画像添付・JPEG 軽量化パイプライン・Blob URL 管理・キャッシュ GC）の実装計画（`docs/plans/plan_05_images.md`）を作成する。
