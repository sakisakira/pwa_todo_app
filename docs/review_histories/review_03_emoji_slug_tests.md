# レビュー・設計変更記録 03: スラッグ正規化・ID採番の絵文字テスト強化

- 日付時刻: 2026-11-28 11:55
- 関連計画: `docs/plans/plan_02_core_domain.md`
- 関連報告: `docs/walkthroughs/walkthrough_02_core_domain.md`

---

## 指摘内容・背景

- コードレビュー時に `sanitizeSlug` / `formatGroupId` のテストに絵文字（サロゲートペアや ZWJ 結合文字）を含む入力ケースがないことが指摘された。

## 対応方針

- `tests/groups.test.js` の `sanitizeSlug` および `formatGroupId` テストへ以下の回帰テストケースを追加し、半端なコード単位が残らず安全な ASCII ファイル名へ正規化されることを保証する。
  - 絵文字のみ（`"🛒🎉"` → `""` / `"0003"`）
  - 絵文字＋英字（`"🛒 shopping 🎉"` → `"shopping"` / `"0004_shopping"`）
  - ZWJ 結合絵文字混在（`"work👨‍👩‍👧‍👦plan"` → `"work_plan"` / `"0005_work_plan"`）

## 反映箇所

- `tests/groups.test.js`: 上記 6 アサーションを追加し、`npm test` 全 26 件パスを確認。
