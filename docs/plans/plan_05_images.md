# Phase 5 実装計画: 画像添付・JPEG 軽量化パイプライン・キャッシュ管理

- 作成日時: 2026-11-28 17:49
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 5）
- 対象仕様書: `docs/spec_v_2_4.md`（5.2, 6.1, 6.4）
- 想定実装報告先: `docs/walkthroughs/walkthrough_05_images.md`

---

## 1. 目的

タスクへの複数枚の画像添付機能を、全 OS・GitHub 画面で確実に表示できる **JPEG 一本化圧縮パイプライン（透過白背景対応）** と、メモリリークを防ぐ **`Blob URL` ライフサイクル管理** および **ローカル画像キャッシュ GC** まで含めてローカル完結で実装する。

---

## 2. 設計方針

1. **純粋ロジックとブラウザ Canvas API の分離**
   - ファイル名生成（`YYYYMMDD_{ランダム6文字}.jpg`）、縦横比維持のリサイズ計算、キャッシュ GC 対象判定を純粋モジュール（`domain/assets.js`）に分離し、`node --test` で決定論的に検証できるようにする。
   - ブラウザ固有の `<canvas>` 圧縮と `URL.createObjectURL` / `URL.revokeObjectURL` 管理は `storage/imagePipeline.js` に閉じ込める。
2. **JPEG 一本化＆透過画像の白背景処理（仕様書 5.2 節）**
   - 長辺最大 `1200px` に縮小（元画像が `1200px` 以下なら拡大しない）。
   - `<canvas>` へ画像を描画する前に必ず `#FFFFFF` で全面を塗りつぶしてから `image/jpeg`（品質 `0.75`）で書き出すことで、透過 PNG が黒背景になるのを防ぐ。
3. **`Blob URL` の確実な解放（仕様書 6.1 節）**
   - `createBlobUrlManager()` で現在表示中の `filename -> blobUrl` を管理し、再描画・グループ切替時に画面から消えた画像の `Blob URL` を即座に `URL.revokeObjectURL()` で解放する（同じ画像が表示され続ける間は再利用してチラつきを防ぐ）。
   - ページ離脱（`pagehide`）時にも全 `Blob URL` を解放する。
4. **未アップロード画像カウントとローカルキャッシュ GC（仕様書 6.1 / 6.4 節）**
   - `assets` ストアのうち `uploaded === false` の件数を `todoStore` の `dirtyCount` に合算する。
   - `runLocalAssetGc()` は「アクティブな全 `tasks/*.md` のいずれからも参照されておらず、かつ `uploaded === true` である画像」のみを IndexedDB から削除する（Phase 7 の同期正常完了後にそのまま呼び出せる構造）。
   - 未アップロード（`uploaded === false`）のままタスクから削除された画像についても、他タスク・アーカイブキューから参照されていなければローカルから整理し、不要なアップロード待ちを残さない。

---

## 3. 作成・更新ファイル一覧

### 新規作成（3 ファイル）

| ファイルパス | 役割 |
|---|---|
| `html/js/domain/assets.js` | `YYYYMMDD_{6文字}.jpg` 生成、パス変換、長辺縮小サイズ計算、GC 対象抽出の純粋ロジック |
| `html/js/storage/imagePipeline.js` | `<canvas>` 白背景塗りつぶし＋リサイズ＋JPEG 圧縮（`compressImageToJpeg`）、および `createBlobUrlManager()` |
| `tests/assets.test.js` | 命名規則、縮小比率計算、キャッシュ GC 判定、`Blob URL` マネージャの解放挙動の単体テスト |

### 更新（6 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/js/storage/todoStore.js` | `attachTaskImage`, `removeTaskImage`, `getAssetBlob`, `runLocalAssetGc`、および `pendingAssetCount` の `dirtyCount` 合算を追加 |
| `html/js/ui/taskList.js` | タスクカードへの `🖼` 添付ボタン、複数枚圧縮添付、サムネイル一覧表示＆`Blob URL` 解放、画像拡大プレビューモーダル制御を追加 |
| `html/index.html` | 複数画像選択用 `<input type="file" accept="image/*" multiple>` と画像拡大プレビュー `<dialog>` を追加 |
| `html/css/app.css` | サムネイル一覧、未取得プレースホルダ、画像削除ボタン、拡大プレビューモーダルのスタイルを追加 |
| `html/js/main.js` | `createBlobUrlManager` の初期化、`pagehide` 時の全解放登録、`APP_VERSION = "0.5.0"` 更新 |
| `tests/todoStore.test.js` | 画像添付・削除・未アップロード件数カウント・繰り返し継承時の参照保護・`runLocalAssetGc()` のテストを追加 |

---

## 4. 機能詳細仕様

### 4.1 ファイル命名と圧縮設定（`domain/assets.js` & `storage/imagePipeline.js`）
- ファイル名: `YYYYMMDD_{ランダム英小文字+数字6文字}.jpg`（例: `20261128_a1b2c3.jpg`）。
- 圧縮設定デフォルト: `maxLongEdge = 1200`, `quality = 0.75`, `mimeType = "image/jpeg"`。
- Markdown 記述: 仕様書 4 節に従いタスク配下に `  - ![{alt}](../assets/{filename})` を追記する（`alt` は元ファイル名から拡張子を除いた短いラベル、または `添付画像`）。

### 4.2 画像キャッシュ管理と GC
- `assets` ストアレコード構造:
  ```js
  {
    filename: "20261128_a1b2c3.jpg",
    blob: Blob,
    uploaded: false,
    size: 98420,
    createdAt: "2026-11-28T17:50:00.000Z"
  }
  ```
- `findGarbageCollectibleAssets(assetRecords, activeMarkdownList)`:
  - 全アクティブグループの Markdown から `extractReferencedAssets()` で参照ファイル名集合を作成。
  - `record.uploaded === true && !referencedSet.has(record.filename)` に該当するファイル名配列を返す。

### 4.3 UI 操作
- タスクカードのアクション列に `🖼` ボタンを追加。クリックでファイルピッカー（複数選択可）を開き、選択された各画像を順次 JPEG 圧縮して添付する。
- タスクカード内にサムネイル一覧を表示（サムネイルクリックで拡大プレビュー `<dialog>`、モーダル内またはサムネイル上の `×` で添付解除）。
- CSP 確認: すでに `img-src 'self' blob: data:` が設定済みのため、新規の CSP 緩和は不要。

---

## 5. 検証方法

1. **自動テスト（`npm test`）**:
   - `tests/assets.test.js`:
     - `generateAssetFilename()` が `YYYYMMDD_[a-z0-9]{6}.jpg` 形式を生成すること
     - `calculateScaledDimensions()` が横長・縦長・規定サイズ以下（拡大しない）を正しく計算すること
     - `findGarbageCollectibleAssets()` が「未参照かつ `uploaded: true`」のみを削除対象とし、参照中や `uploaded: false` を保護すること
     - `createBlobUrlManager()` が不要になった `Blob URL` のみを `revokeObjectURL()` し、`revokeAll()` で全件解放すること
   - `tests/todoStore.test.js`:
     - `attachTaskImage` で `assets` ストア保存（`uploaded: false`）・Markdown 追記・`pendingAssetCount` / `dirtyCount` 加算が行われること
     - `removeTaskImage` で未アップロード孤児のみローカル削除され、他タスクから参照中の画像は保護されること
     - `runLocalAssetGc()` が参照外の `uploaded: true` 画像のみを IndexedDB から削除すること
2. **ブラウザ実画面確認**:
   - 透過 PNG を含む複数枚の画像をタスクに添付し、白背景の軽量 JPEG（`image/jpeg`、長辺 1200px 以下）として IndexedDB の `assets` ストアに保存されること。
   - サムネイル表示・拡大プレビュー・リロード後復元・グループ移動（画像リンク維持）・削除が動作し、CSP エラーが出ないこと。

---

## 6. 完了条件

- 新規 3 ファイル・更新 6 ファイルが計画通りに実装され、`npm test` が全件パスすること。
- 外部依存ゼロ・CSP 違反ゼロ・`innerHTML` 不使用が維持されていること。
- 実装結果を `docs/walkthroughs/walkthrough_05_images.md` に記録すること。
