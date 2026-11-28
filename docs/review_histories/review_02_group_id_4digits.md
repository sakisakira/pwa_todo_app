# レビュー・設計変更記録 02: グループ ID 通し番号の 4 桁スタート化

- 日付時刻: 2026-11-28 11:42
- 関連計画:
  - `docs/plans/plan_00_overall_phases.md`
  - `docs/plans/plan_02_core_domain.md`

---

## 指摘内容・背景

- 仕様書（`docs/spec_v_2_3.md` 3 節）ではグループ ID の通し番号を 3 桁（例: `001_inbox`）としていたが、ユーザーより「念のため数字は 4 桁スタートとしたい（例: `0001_inbox`）」との変更要望あり。

## 対応方針

1. **採番フォーマットを 4 桁ゼロ埋めへ変更**
   - `formatGroupId(num, slug)` のゼロ埋め桁数を 4 桁（`String(num).padStart(4, "0")`）とする（例: `0001_inbox`, `0003`）。
   - 初期セットアップ時のインボックスも `0001_inbox` / `tasks/0001_inbox.md` とする。
2. **既存 ID パースの柔軟性維持**
   - マージ時の先頭番号抽出（衝突判定）は桁数固定にせず先頭の連続数字（`/^(\d+)(?:_(.*))?$/`）を解釈することで、将来 5 桁になっても、手作成の 3 桁 ID が混在しても破綻しない設計とする。

## 反映箇所

- `docs/plans/plan_00_overall_phases.md`: Phase 6 の初期ファイル記載を `tasks/0001_inbox.md` へ更新。
- `docs/plans/plan_02_core_domain.md`: `formatGroupId`・`createInitialGroupsData`・競合再採番例およびテストケースを 4 桁基準へ更新。
