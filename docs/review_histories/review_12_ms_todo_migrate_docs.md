# レビュー対応記録 12: MS To Do 移行手順の補足＆タスクメモ機能の将来計画追記

- 作成日時: 2026-11-29 19:05
- 関連計画: `docs/plans/plan_11_ms_todo_migration_tool.md`
- 仕様変更の有無: なし（現行仕様 v2.4 は維持し、将来計画および移行手順書へ反映）

---

## 1. 実データ検証で得られたフィードバック

1. **Graph Explorer の Modify Permissions 表示条件**:
   - URL 欄を初期値 `.../v1.0/me` のままにすると `User.Read` のみ表示され、`Tasks.Read` が出てこない。URL 欄に `https://graph.microsoft.com/v1.0/me/todo/lists` を入力してから Modify permissions を開く手順の明記が必要。
2. **個人 Microsoft アカウントでの `/attachments` 401 制限**:
   - リスト・タスク・サブタスクは正常取得できるが、添付ファイル付きタスクがある場合に `/attachments` 取得で `401 Unauthorized` が発生し、`--skip-attachments` 付与で全 21 リスト（約 2 MB）のダンプに成功。
3. **タスクメモ（Notes）の需要**:
   - 実データ変換レポート上でメモ付きタスクが 142 件確認されたため、将来の仕様拡張候補として記録。

## 2. 対応内容

- `tools/ms-todo-migrate/README.md` に、Graph Explorer の URL 入力必須手順と、添付ファイル付きタスクで `401` が出た際の `--skip-attachments` 対処法を追記。
- `FUTURE_PLANS.md` に「タスクメモ（Notes）機能の追加」セクションを追記。
