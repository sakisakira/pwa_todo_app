# レビュー・設計変更記録 04: Markdown 手編集時のパース警告（`warnings`）記録

- 日付時刻: 2026-11-28 12:39
- 関連計画:
  - `docs/plans/plan_02_core_domain.md`
  - `docs/plans/plan_00_overall_phases.md`（Phase 3 以降の UI 表示に活用）
- 関連報告: `docs/walkthroughs/walkthrough_02_core_domain.md`

---

## 指摘内容・背景

- GitHub 画面や手元のエディタから `.md` を直接編集した際に、書式ミス（例: `due:2026-1-23` のゼロ埋め忘れ、`- [] ...` のスペース抜け、4 スペースインデント等）が発生した場合の挙動を確認した。
- シリアライザや AST を複雑にして未知行を丸ごと保持する方向は採用せず（消失しても Git コミット履歴から復元可能）、厳格サブセットのシンプルさを維持しつつ、**パース警告が発生したことをアプリ画面に表示できるようにしたい**という方針で合意した。

## 対応方針

1. `parseTaskDocument()` の戻り値に軽量な `warnings` 配列（`{ line, kind, text }`）を追加する。
   - `kind: "invalid_metadata"`: 行末の `` `due:...` `` / `` `repeat:...` `` が書式不正または存在しない日付だった場合に記録（該当トークンは従来通りタスク本文にそのまま残す）。
   - `kind: "unrecognized_line"`: 空行を除く構文外の行（スペース抜け、4 スペースインデント、自由記述メモ、孤立サブタスク等）を記録。
2. `serializeTaskDocument()` の仕様・出力フォーマットは変更しない。
3. Phase 3 以降の UI 実装で、`doc.warnings.length > 0` の際に画面上へ注意バナーを表示する。

## 反映箇所

- `html/js/domain/markdown.js`: `extractTrailingMetadata()` に `invalidTokens` 検出を追加、`parseTaskDocument()` に `warnings` 収集を追加。
- `tests/markdown.test.js`: 不正メタデータ（`due:2026-1-23`, `due:2026-02-30`）および構文外行の警告記録テストを追加。
- `npm test`: 全 27 件パスを確認。
