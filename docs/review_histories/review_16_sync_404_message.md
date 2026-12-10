# レビュー対応記録 16: `getTree()` 404/未初期化時のエラーメッセージを明確化（v1.3.6）

- 作成日時: 2026-12-10 22:08
- 関連計画: `docs/plans/plan_19_sync_recovery_offline_sw_top_input.md`
- 対象バージョン: `v1.3.5` → `v1.3.6`
- 仕様変更の有無: なし（エラーメッセージ文言の改善のみのため仕様書更新不要）

---

## 1. 指摘内容

- `html/js/sync/syncEngine.js` の `tree.status === "empty_or_missing_branch"` 時、リポジトリ改名やブランチ違い・PAT 権限不足による HTTP `404` でも「リポジトリが未初期化です」とだけ表示され、原因が誤解されやすかった。

## 2. 対応内容

- `html/js/sync/syncEngine.js` のメッセージを「リポジトリまたはブランチが見つからないか、未初期化です。設定画面でリポジトリ名・ブランチ名・PAT 権限を確認してください。」へ改善した。
- SW キャッシュ更新のため `APP_VERSION` / `CACHE_VERSION` / `package.json` を `1.3.6` に更新した。

## 3. 検証

- `npm test`: 全 88 テストパスを確認。
