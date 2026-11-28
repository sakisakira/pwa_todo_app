# Phase 2 実装報告書: コアロジック層（Domain）＆単体テスト

- 作成日時: 2026-11-28 11:46
- 最終更新日時: 2026-11-28 12:39（Markdown パース時の軽量警告 `warnings` 収集とテストを追加）
- 関連計画: `docs/plans/plan_02_core_domain.md`（ロードマップ: `docs/plans/plan_00_overall_phases.md` Phase 2）
- 関連レビュー履歴:
  - `docs/review_histories/review_02_group_id_4digits.md`
  - `docs/review_histories/review_03_emoji_slug_tests.md`
  - `docs/review_histories/review_04_markdown_parse_warnings.md`

---

## 1. 変更の意図と要点

- **UI・ストレージ・通信から完全に独立した純粋ドメイン層 (`html/js/domain/`)**:
  - すべての関数で現在時刻やグローバル状態への暗黙依存を排除し、日付やタイムスタンプを引数渡しとすることで、ブラウザ・Node.js のどちらでも 100% 決定論的に動作・テストできるようにした。
- **4 桁通し番号スタート＆柔軟な ID 解釈 (`groups.js`)**:
  - レビュー反映に従い、新規採番を `0001_inbox` / `0003` の 4 桁ゼロ埋めとしつつ、既存 ID のパースは桁数非固定にして 3 桁・5 桁以上とも両立させた。
  - `groups.json` の構文エラー (`kind: "syntax"`) とスキーマ不正 (`kind: "schema"`) を例外なく判別して返す設計とし、Phase 8 の安全フォールバックへそのまま接続できる形にした。
- **厳格サブセットの Markdown ラウンドトリップ (`markdown.js`)**:
  - 行末から順に `` `due:YYYY-MM-DD` `` / `` `repeat:...` `` のみを抽出するロジックにより、タスク本文中のバッククォートへの誤爆を防止。
  - 仕様書 4 節の記述例（サブタスク・複数添付画像・コンフリクトセクション `## `）を 1 文字単位でラウンドトリップ再現できることを確認した。
- **タイムゾーン安全な日付計算とイミュータブルな繰り返し分裂 (`recurrence.js`)**:
  - `YYYY-MM-DD` を整数部品および `Date.UTC` で計算し、ローカルタイムゾーン由来の 1 日ズレを防止。
  - `1/31 + monthly → 2/28（うるう年は 2/29）`、`2024-02-29 + yearly → 2025-02-28` の月末丸めと、`after-Nd` の完了日基準算出を実装。
  - 完了時の分裂処理では元タスクを破壊せず、次回分のサブタスクをすべて未完了リセット・画像リンクを複製して引き継ぐ。
- **データ非消失マージと自動再採番 (`merge.js`)**:
  - Markdown 競合時はリモートと完全一致するタスクを重複除外し、差分がある場合のみ末尾へ `## ⚠️ 競合した変更 (...)` ブロックを追加する。
  - `groups.json` 競合時はローカル新規グループの通し番号・ID・ファイル名衝突を検知し、元のスラッグを保持したまま `nextId` で自動再採番し、`renumbered` 変換マップを返す。

---

## 2. 作成ファイル一覧

- コアロジック (`html/js/domain/`):
  - `html/js/domain/groups.js`
  - `html/js/domain/recurrence.js`
  - `html/js/domain/markdown.js`
  - `html/js/domain/merge.js`
- 単体テスト (`tests/`):
  - `tests/groups.test.js`（7 件）
  - `tests/recurrence.test.js`（7 件）
  - `tests/markdown.test.js`（5 件）
  - `tests/merge.test.js`（5 件）

---

## 3. 検証結果

- コマンド: `npm test`（`node --test`、Node.js `v24.13.0`）
  - 結果: **27 passed / 0 failed**（既存スモークテスト 3 件＋新規ドメインテスト 24 件）
- コマンド: `git status --short`
  - 計画通りのファイルのみ追加されており、一時ファイルや不要ファイルの混入なし。

---

## 4. 次のステップ

- Phase 3（ローカル永続化 IndexedDB ＆ 基本 ToDo UI: Local-First MVP）の実装計画（`docs/plans/plan_03_local_ui.md`）を作成する。
