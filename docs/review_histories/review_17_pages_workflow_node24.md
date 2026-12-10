# レビュー対応記録 17: GitHub Pages ワークフローの 2 ジョブ分離および Node.js 24 対応アクション更新

- 作成日時: 2026-12-10 22:17
- 関連計画: `docs/plans/plan_18_public_release_prep.md`
- 仕様変更の有無: なし（CI/CD ワークフロー改善のみのため仕様書更新不要）

---

## 1. 指摘・確認内容

- 単一ジョブ構成で `Re-run jobs` を実行した際に `github-pages` アーティファクトが重複生成されて `deploy-pages` が失敗した。
- GitHub Actions 実行ログに Node.js 20 非推奨警告（`actions/checkout@v4`, `actions/configure-pages@v5`, `actions/deploy-pages@v4`, `actions/upload-artifact@v4`）が表示されていた。

## 2. 対応内容

- `.github/workflows/pages.yml` を公式推奨の 2 ジョブ構成（`build` → `deploy`）へ分離し、デプロイ失敗時の `Re-run failed jobs` でもアーティファクト重複が起きないようにした。
- 使用アクションをすべて Node.js 24 ネイティブ対応版（`actions/checkout@v5`, `actions/configure-pages@v6`, `actions/upload-pages-artifact@v5`, `actions/deploy-pages@v5`）へ更新した。
