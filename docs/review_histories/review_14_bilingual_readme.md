# レビュー対応記録 14: README の日英バイリンガル化（`README.md` 英語化・`README_ja.md` 分離）

- 作成日時: 2026-12-06 14:41
- 関連計画: `docs/plans/plan_18_public_release_prep.md`
- 仕様変更の有無: なし（ドキュメント構成変更のみのため仕様書更新不要）

---

## 1. 指摘内容

- 公開リポジトリのトップページである `README.md` を英語版にし、日本語版は `README_ja.md` として分離したうえで、双方の冒頭に相互リンクを配置したい。

## 2. 対応内容

- 既存の日本語 README を `README_ja.md` として保存し、冒頭に `**Language:** [English](README.md) | **日本語**` リンクを追加した。
- `README.md` を英語版の全面書き下ろしへ差し替え、冒頭に `**Language:** **English** | [日本語](README_ja.md)` リンクを配置した（アプリ UI および `docs/` 配下が日本語である旨、多言語対応は将来予定だが時間がかかるため気軽に Fork して好みの言語へ書き換えてほしい旨を明記）。
- 両ファイルのディレクトリ構成図にも `README.md` / `README_ja.md` を反映した。
- 英語版 `README.md` に登場する日本語 UI ラベル（`## ⚠️ 競合した変更`, `🖼 画像 (N)`, `カメラを起動してスキャン` 等）をすべて「実 UI 表記＋英語訳」の形式へ統一した。
- 日英両 README に、PWA の「ホーム画面に追加」（および PC インストール）でネイティブアプリのように使える点と、アーカイブ済みタスクは Git 上の Markdown を手動で `tasks/` へ戻して復活させる設計である旨を追記した。
- 実地検証で迷いやすかった GitHub Pages 設定手順（`Static HTML` 等の Configure ボタン不要、Settings 左メニューではなくリポジトリ上部の `Actions` タブから `Deploy PWA to GitHub Pages` → `Run workflow` を実行する旨）を日英両 README の Step 1 へ補足した。
