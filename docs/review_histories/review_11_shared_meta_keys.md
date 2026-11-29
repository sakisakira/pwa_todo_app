# レビュー対応記録 11: IndexedDB メタデータキー（`META_KEYS`）の `Object.freeze` 一元化

- 作成日時: 2026-11-29 15:59
- 対象フェーズ: Phase 8 完了後レビュー
- 仕様変更の有無: なし（内部リファクタリングのため仕様書更新不要）

---

## 1. 背景・指摘事項

- IndexedDB の `syncMeta` ストアは汎用キー・バリューストア（`getMeta(key)` / `putMeta(key, value)`）であり、キー文字列の打ち間違いや定義ズレは実行時まで検知できない。
- これまで `META_KEY_MANIFEST` / `META_KEY_UI_STATE` が `html/js/storage/todoStore.js` と `html/js/sync/syncEngine.js` の両方で重複定義されていた。

## 2. 対応内容

- `html/js/storage/db.js` に既存の `STORES` と並べて `export const META_KEYS = Object.freeze({ MANIFEST: "manifest", UI_STATE: "uiState", SYNC_STATE: "syncState" })` を追加。
- `html/js/storage/todoStore.js` および `html/js/sync/syncEngine.js` のローカル定数を廃止し、`db.js` から `META_KEYS` をインポートして参照するよう統一。

## 3. 検証

- `npm test`: 全 62 テストパスを確認。
