# レビュー・設計変更記録 07: 画像ファイル名衝突時のローカル再生成リトライ追加

- 日付時刻: 2026-11-28 18:37
- 関連計画: `docs/plans/plan_05_images.md`
- 関連報告: `docs/walkthroughs/walkthrough_05_images.md`

---

## 指摘内容・背景

- `generateAssetFilename()` の 6 文字ランダム英数字は衝突確率が極めて低いものの、万が一既存のローカル画像ファイル名と衝突した際に無条件上書きするよりも、リトライしてユニークなファイル名を採番した方が安全であり複雑度もほとんど増えないとの指摘あり。

## 対応方針

- `todoStore.attachTaskImage()` 内で、候補ファイル名が IndexedDB `assets` ストアまたはアクティブな全グループの Markdown 参照内に既に存在する場合、`generateAssetFilename()` で最大 10 回リトライして未使用のファイル名へ差し替える。
- 10 回連続衝突した場合は上書きせず例外を投げて異常停止する。
- 決定論的な乱数注入を用いて衝突リトライ＆既存画像非上書きの単体テストを追加する。

## 反映箇所

- `html/js/storage/todoStore.js`: `attachTaskImage()` に最大 10 回の重複チェック＋再生成ループを追加。
- `tests/todoStore.test.js`: 衝突発生時のリトライと既存 Blob 保護のテストを追加（`npm test` 全 42 件パス）。
