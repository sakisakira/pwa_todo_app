# レビュー対応記録 13: `syncEngine.js` の CAS 書き戻し重複処理を共通ヘルパー化

- 作成日時: 2026-12-05 09:57
- 関連計画: `docs/plans/plan_15_sync_race_and_input_stability.md`
- 仕様変更の有無: なし（内部リファクタリングのため仕様書更新不要）

---

## 1. 指摘内容

- Plan 15 で追加した `html/js/sync/syncEngine.js` の Step 3-2（通常 Push・競合マージ Push・同一内容採用・通常 Pull）に、ほぼ同一の `storage.getGroup()` → 差分チェック → `resyncRequested = true` / `storage.putGroup()` 処理が 4 箇所へ重複していた。

## 2. 対応内容

- `html/js/sync/syncEngine.js` 内に共通ヘルパー `commitGroupSyncResult({ group, snapshotMarkdown, nextMarkdown, nextSha, advanceShaOnRace, rejectIfDirty, clearFlags })` を切り出し、4 箇所すべてをこのヘルパー呼び出しへ統一した。

## 3. 検証

- `npm test`: 全 84 テストパスを確認。
