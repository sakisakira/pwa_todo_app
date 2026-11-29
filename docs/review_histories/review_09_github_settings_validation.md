# レビュー・設計変更記録 09: GitHub 設定入力バリデーションの厳格化

- 日付時刻: 2026-11-29 09:49
- 関連計画: `docs/plans/plan_06_github_setup.md`
- 関連報告: `docs/walkthroughs/walkthrough_06_github_setup.md`

---

## 指摘内容・背景

- 公開 GitHub Pages 上で不特定ユーザーが設定入力する可能性も踏まえ、`validateGitHubSettings()` の入力チェック強度を確認した。
- クライアントサイド完結かつ `encodeURIComponent()` / `textContent` / CSP によりセキュリティ上の問題はないものの、以下の入力ミスを保存前に明確に弾く改善余地があった：
  1. PAT に全角文字・改行・空白が混入すると `fetch()` のヘッダー構築で分かりにくい例外（ネットワークエラー扱い）になる。
  2. Owner / Repo 名が GitHub 命名規則外（URL 丸ごと貼り付け、`..` 等）の場合に API 呼び出し前に弾いた方が親切。

## 対応方針

- `html/js/storage/settings.js` の `validateGitHubSettings()` を以下へ強化する：
  - `owner`: 半角英数字とハイフン（先頭・末尾ハイフン不可、39 文字以内）
  - `repo`: 半角英数字と `. _ -` のみ（100 文字以内、`.` / `..` 不可）
  - `branch`: 空白・制御文字・`..` を拒否
  - `pat`: ASCII 可視文字（`/^[\x21-\x7e]+$/`）のみ許可
- `tests/githubSyncSetup.test.js` へ `..` リポジトリ名および非 ASCII／改行混入 PAT の拒否テストを追加する。

## 反映箇所

- `html/js/storage/settings.js`
- `tests/githubSyncSetup.test.js`（`npm test` 全 48 件パスを確認）
