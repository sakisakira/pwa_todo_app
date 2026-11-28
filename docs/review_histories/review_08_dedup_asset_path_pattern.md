# レビュー・設計変更記録 08: `ASSET_PATH_PATTERN` の重複定義解消

- 日付時刻: 2026-11-28 22:21
- 関連計画: `docs/plans/plan_05_images.md`
- 関連報告: `docs/walkthroughs/walkthrough_05_images.md`

---

## 指摘内容・背景

- `ASSET_PATH_PATTERN`（`/^\.\.\/assets\/([^/?#]+)$/`）が `html/js/domain/markdown.js` と `html/js/domain/assets.js` の 2 箇所に重複定義されていた。

## 対応方針

- `markdown.js` 側の `ASSET_PATH_PATTERN` を `export` し、`assets.js` からインポートして再利用することで循環参照なく 1 箇所へ集約する。

## 反映箇所

- `html/js/domain/markdown.js`: `ASSET_PATH_PATTERN` を `export` 化。
- `html/js/domain/assets.js`: 重複定義を削除し `markdown.js` からインポート。
- `npm test`: 全 42 件パスを確認。
