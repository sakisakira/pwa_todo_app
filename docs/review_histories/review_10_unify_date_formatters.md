# レビュー・設計変更記録 10: ローカル日時フォーマット関数の共通化

- 日付時刻: 2026-11-29 13:36
- 関連計画: `docs/plans/plan_07_sync_engine.md`
- 関連報告: `docs/walkthroughs/walkthrough_07_sync_engine.md`

---

## 指摘内容・背景

- `html/js/sync/syncEngine.js` の `formatConflictTimestamp(date)` を含むローカル日時フォーマット関数（`YYYY-MM-DD` / `YYYY-MM-DD HH:mm`）が `syncEngine.js`、`todoStore.js`、`taskList.js` の 3 箇所に分散していた。

## 対応方針

- 既存の日付ユーティリティである `html/js/domain/recurrence.js` に `formatLocalDate(date)` と `formatLocalDateTime(date)` を集約し、3 箇所＋`main.js` から共通利用するようリファクタリングする。

## 反映箇所

- `html/js/domain/recurrence.js`: `formatLocalDate` / `formatLocalDateTime` を追加。
- `html/js/sync/syncEngine.js`, `html/js/storage/todoStore.js`, `html/js/ui/taskList.js`, `html/js/main.js`: 重複関数を削除し共通関数へ統一。
- `tests/recurrence.test.js`: 共通フォーマット関数の単体テストを追加（`npm test` 全 57 件パス）。
