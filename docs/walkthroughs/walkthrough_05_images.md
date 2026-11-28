# Phase 5 実装報告書: 画像添付・JPEG 軽量化パイプライン・キャッシュ管理

- 作成日時: 2026-11-28 18:00
- 最終更新日時: 2026-11-28 22:21（`ASSET_PATH_PATTERN` の重複定義を `markdown.js` へ集約）
- 関連計画: `docs/plans/plan_05_images.md`（ロードマップ: `docs/plans/plan_00_overall_phases.md` Phase 5）
- 関連レビュー履歴:
  - `docs/review_histories/review_07_asset_filename_retry.md`
  - `docs/review_histories/review_08_dedup_asset_path_pattern.md`
- 対象仕様書: `docs/spec_v_2_4.md`（5.2, 6.1, 6.4）

---

## 1. 変更の意図と要点

- **画像命名・リサイズ計算・キャッシュ GC の純粋ロジック分離 (`html/js/domain/assets.js`)**:
  - 仕様書 5.2 節の `YYYYMMDD_{ランダム英数6文字}.jpg` 命名（`crypto.getRandomValues` 利用＋テスト用 PRNG 注入対応）、Markdown 構文を壊さない `alt` 文字列正規化、長辺最大 `1200px` への拡大なし縮小計算を実装。
  - 仕様書 6.1 節のローカル画像キャッシュ GC 判定（全アクティブ `tasks/*.md` から未参照かつ `uploaded === true` のみ抽出）を純粋関数として切り出した。
- **透過白背景付き JPEG 一本化パイプライン＆`Blob URL` 解放管理 (`html/js/storage/imagePipeline.js`)**:
  - `<canvas>` 描画前に必ず `#FFFFFF` で全面を塗りつぶすことで、透過 PNG が黒背景になるのを防止しつつ `image/jpeg`（品質 `0.75`）へ統一圧縮。
  - `createBlobUrlManager()` を導入し、再描画・グループ切替時に画面から消えた画像の `Blob URL` を `retainOnly()` で即座に `URL.revokeObjectURL()` 解放、ページ離脱（`pagehide`）時にも `revokeAll()` で全解放する構造にした。
- **ストア・UI 統合と非同期レース防止 (`todoStore.js`, `taskList.js`, `index.html`, `app.css`, `main.js`)**:
  - `assets` ストアの未アップロード件数（`pendingAssetCount`）を `dirtyCount` に合算。
  - タスクカードに `🖼` 添付ボタン（複数選択可）、サムネイル一覧、拡大プレビュー `<dialog>` モーダル、画像削除を追加。
  - サムネイルの非同期 `Blob` 読込では `renderGeneration` 世代カウンタを用い、高速なグループ切替時の描画競合を防止した。
  - 未アップロードのままタスクから削除された画像は、他タスク（繰り返し分裂継承先など）や `archiveQueue` から参照されていなければローカルから即時削除し、無駄なアップロード待ちを残さないようにした。

---

## 2. 作成・更新ファイル一覧

### 新規作成（3 ファイル）
- `html/js/domain/assets.js`: ファイル名生成、パス変換、`alt` サニタイズ、長辺縮小計算、キャッシュ GC 対象判定
- `html/js/storage/imagePipeline.js`: Canvas 白背景 JPEG 圧縮パイプライン（`compressImageToJpeg`）、`createBlobUrlManager`
- `tests/assets.test.js`: 命名規則、縮小比率計算、GC 判定、`Blob URL` 再利用＆解放の単体テスト（5 件）

### 更新（6 ファイル）
- `html/js/storage/todoStore.js`: `attachTaskImage`, `removeTaskImage`, `getAssetBlob`, `runLocalAssetGc`, `pendingAssetCount` 合算を追加
- `html/js/ui/taskList.js`: `🖼` 添付ボタン、複数枚圧縮添付、サムネイル描画＆`Blob URL` 解放、拡大プレビューモーダル制御を追加
- `html/index.html`: 複数画像選択用 `<input type="file">` と画像拡大プレビュー `<dialog>` を追加
- `html/css/app.css`: サムネイルグリッド、プレースホルダ、削除ボタン、拡大プレビューモーダルのスタイルを追加
- `html/js/main.js`: `createBlobUrlManager` 結線、`pagehide` 全解放登録、`APP_VERSION = "0.5.0"` 更新
- `tests/todoStore.test.js`: 画像添付・削除（繰り返し継承による参照中保護含む）・`runLocalAssetGc()`・`dirtyCount` の統合テストを追加

---

## 3. 検証結果

- コマンド: `npm test`（`node --test`、Node.js `v24.13.0`）
  - 結果: **42 passed / 0 failed**（既存 35 件＋新規 7 件）
- コマンド: `git status --short`
  - 計画通りのファイルのみ変更・追加されており、一時ファイルの混入なし。

---

## 4. 次のステップ

- ユーザーの手元ブラウザでの動作確認・コード確認（透過 PNG を含む複数枚の添付・白背景 JPEG 圧縮・拡大プレビュー・リロード復元）。
- 問題なければ Phase 6（GitHub ストレージクライアント・設定画面・初回セットアップ）の実装計画（`docs/plans/plan_06_github_setup.md`）を作成する。
