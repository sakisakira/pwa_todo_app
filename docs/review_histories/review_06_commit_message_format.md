# レビュー・設計変更記録 06: GitHub 同期時のコミットメッセージ規約

- 日付時刻: 2026-11-28 17:16
- 関連計画:
  - `docs/plans/plan_00_overall_phases.md`（Phase 4, 6, 7）
  - `docs/plans/plan_04_recurrence_archive.md`
- 関連仕様書: `docs/spec_v_2_4.md`（6.3 節）

---

## 指摘内容・背景

- 仕様書に GitHub Contents API（`PUT /contents/...`）へ渡す必須パラメータ `message`（コミットメッセージ）の形式が未定義だった。
- スラッグなしグループ（例: `tasks/0003.md`）でも GitHub のコミット履歴を見ただけでどのグループへの変更か判別できる形式が望ましい。

## 対応方針

- **英語プレフィックス＋ファイルパス＋グループ表示名併記（案 B）** を採用する：
  - 初期化: `init: create tasks/0001_inbox.md (インボックス)` / `init: create groups.json`
  - タスク同期: `sync: update tasks/{id}.md ({グループ名})` / `sync: create tasks/{id}.md ({グループ名})`
  - マニフェスト同期: `sync: update groups.json`
  - 画像アップロード: `asset: upload assets/{filename}`
  - アーカイブ追記: `archive: append {N} task(s) to archive/{id}_{year}.md ({グループ名})`
  - 競合マージ: `conflict: merge tasks/{id}.md ({グループ名})`
- Phase 4 の `archiveQueue` レコードにも `groupName` を保持させ、Phase 7 でそのまま上記コミットメッセージを生成できるようにする。

## 反映箇所

- `docs/spec_v_2_4.md`: 6.3 節および改訂履歴へ追記。
