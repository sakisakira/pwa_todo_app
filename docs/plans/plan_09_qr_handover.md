# Phase 9 実装計画: アプリ内 QR コード引き継ぎ（PC 生成＆スマホスキャン）

- 作成日時: 2026-11-29 16:07
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 9）
- 対象仕様書: `docs/spec_v_2_4.md`（6.2）
- 事前承認事項: **同梱する軽量 QR ライブラリの選定（下記 2 節）**
- 想定実装報告先: `docs/walkthroughs/walkthrough_09_qr_handover.md`

---

## 1. 目的

iOS Safari における「標準ブラウザとホーム画面 PWA 間のストレージ分離問題」を回避しつつ、PC で設定・更新した GitHub リポジトリ情報および Fine-grained PAT（有効期限日含む）を、**外部サーバーや外部 CDN を一切介さずに**スマホ PWA へ安全・簡単に引き継げるようにする。

- **PC 側（送信）**: 設定画面からブラウザ内のみで QR コード画像を生成表示（緊急時用の JSON コピーも併設）。
- **スマホ側（受信）**: PWA アプリ内カメラ（`getUserMedia`）による QR スキャナで即座に設定を取り込み保存・接続確認（緊急時用の手動 JSON コピペ入力欄も併設）。

---

## 2. 【事前承認依頼】同梱 QR ライブラリの選定

`AI_RULES.md`（依存関係の制限）および仕様書 6.2 節（外部 CDN 不使用・厳格 CSP 維持）に基づき、**リポジトリ内（`html/js/vendor/qr/`）へセルフホスト同梱する軽量 Pure JS ライブラリ**の候補を比較しました。

### 技術的前提
- **Android Chrome** はブラウザ標準の `BarcodeDetector` API で QR 読み取りが可能ですが、**iOS Safari / iOS PWA は `BarcodeDetector` 未対応**のため、JS フォールバック用デコーダが必須です。
- WASM ベース（例：`zxing-wasm`）は `script-src 'wasm-unsafe-eval'` 等へ CSP を緩める必要があるため除外し、**現行 CSP（`script-src 'self'`）を一切緩めず動作する Pure JS** に絞っています。

### 候補比較

| 候補 | 役割 | 依存 / 形式 | サイズ目安 | ライセンス | 評価 |
|---|---|---|---|---|---|
| **案 1（推奨）: `paulmillr/qr`（npm: `qr`）** | **生成＋読み取り 両対応** | 依存 0 / **ネイティブ ESM** / Pure JS | 合計 ~12〜20 KB (gzip) ※最小2ファイル構成 | MIT / Apache-2.0（デュアル） | **◎ 推奨**：暗号ライブラリ（`@noble/*`）作者による監査重視・極小コード。1 ライブラリで生成・読取が完結し、バンドラ不要でそのままブラウザ＆`node:test` から import 可能。 |
| 案 2: Nayuki `qrcodegen` ＋ `jsQR` | 生成（Nayuki）＋ 読取（jsQR） | 依存 0 / UMD・グローバル前提（ESM 化ラッパー要） | 約 11 KB + 127 KB (min) | MIT ＋ Apache-2.0 | ○ 実績豊富だが、`jsQR` はサイズが大きくメンテ停滞気味、かつ ESM 直接 import に変換が必要。 |
| 案 3: `BarcodeDetector` のみ（ライブラリなし） | 読み取りのみ | ブラウザ標準 API | 0 KB | — | × **iOS Safari / iOS PWA で動作しない**ため要件未達。 |

### 推奨構成（承認をお願いしたい構成）
- **`paulmillr/qr`（npm パッケージ `qr`）** から最小必要ファイル（`index.js`, `decode.js`, `LICENSE`）のみを `html/js/vendor/qr/` へ同梱（バージョン・取得元を `html/js/vendor/qr/README.md` に記録、`package.json` のランタイム依存は 0 のまま維持）。
- 読み取り時は **「① ネイティブ `BarcodeDetector`（対応環境で高速） → ② 未対応環境（iOS PWA 等）は同梱 `paulmillr/qr` の `decodeQR()` へ自動フォールバック」** の 2 段構成とする。

---

## 3. 作成・更新ファイル一覧

### 新規作成（4 ファイル ＋ 同梱ベンダ最小一式）

| ファイルパス | 役割 |
|---|---|
| `html/js/vendor/qr/` | 承認取得後に同梱する `paulmillr/qr` 最小ファイル一式（`index.js`, `decode.js`, `LICENSE`, `README.md`） |
| `html/js/domain/handover.js` | 引き継ぎ用 JSON ペイロードのシリアライズ・パース・バリデーション（`validateGitHubSettings` 再利用） |
| `html/js/ui/qrHandoverModal.js` | QR 生成（`<canvas>` 整数スケーリング描画＋閉じる時のクリア）、アプリ内カメラ制御（`getUserMedia` / `playsinline` / 背面カメラ優先 / 確実なトラック停止）、2 段 QR デコード、手動 JSON コピペ取り込み UI |
| `tests/qrHandover.test.js` | ペイロード生成・検証・不正 JSON 拒否テスト、および **同梱エンコーダ → RGBA ピクセル生成 → 同梱デコーダの完全ラウンドトリップ自動テスト** |

### 更新（4 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/index.html` | 設定モーダル内に「スマホ連携（QR 生成／スキャン）」ボタン群を追加。`#qr-export-dialog`（QR 表示モーダル）および `#qr-import-dialog`（カメラ QR スキャナ＋手動 JSON 入力モーダル）を追加 |
| `html/css/app.css` | QR コード Canvas 表示枠、PAT 取扱い注意ボックス、カメラスキャナ `<video>` 枠＆ターゲットガイド、手動入力エリアのレスポンシブスタイルを追加 |
| `html/js/ui/settingsModal.js` | QR 表示／取り込みトリガーを接続。QR・手動 JSON から取り込んだ設定をフォーム反映＆`localStorage` 保存し、即座に接続確認・同期開始へ連携 |
| `html/js/main.js` | `qrHandoverModal` の初期化・結線、`pagehide` / `visibilitychange(hidden)` 時のカメラ自動停止連携、`APP_VERSION = "0.9.0"` 更新 |

---

## 4. 詳細仕様

### 4.1 引き継ぎ JSON ペイロード（`html/js/domain/handover.js`）
- コンパクトな JSON（余白なし）でエンコードし、QR コードのバージョン（密度）を抑えてスマホカメラでの読み取り精度を高める：
  ```json
  {"v":1,"owner":"your-username","repo":"my-todo-data","branch":"main","pat":"github_pat_...","patExpiresAt":"2027-02-28"}
  ```
- `patExpiresAt` 未設定時はキーを省略（パース時は `""` に正規化）。
- 手動コピペ時の利便性のため、`v` フィールドが省略された `{ owner, repo, branch, pat, patExpiresAt }` も受け入れる（`v` が指定されている場合は `v === 1` のみ許可）。
- 出力前・取り込み後の双方で既存の `validateGitHubSettings()` を必ず通過させ、不正文字・制御文字・必須項目欠落を遮断する。

### 4.2 PC 側：QR コード生成表示（`#qr-export-dialog`）
- 設定画面の入力値（未保存の編集内容または保存済み設定）を検証したうえで `encodeQR(json, "raw")`（2 次元 boolean 配列）を生成し、`<canvas>` へクワイエットゾーン（4 モジュール余白）付き・整数ピクセル倍率でくっきり描画する。
- モーダル内にセキュリティ注意喚起（**「PAT が含まれるため、スクリーンショット保存や第三者への共有は行わないでください」**）を明示する。
- 緊急時用に「設定 JSON をコピー」ボタンも併設する。
- モーダルを閉じた際に `<canvas>` を白紙クリアし、画面・メモリに QR イメージを残さない。

### 4.3 スマホ側：アプリ内カメラ QR スキャン＆手動入力（`#qr-import-dialog`）
- **カメラ起動（iOS PWA 対応）**:
  - ユーザー操作（ボタン押下）起点で `navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false })` を呼び出す。
  - `<video playsinline muted autoplay>` を使用し、iOS Safari / PWA でフルスクリーン化せずモーダル内にインライン表示する。
- **2 段デコードループ（約 180ms 間隔）**:
  - `<video>` のフレームをオフスクリーン `<canvas>`（長辺最大 720px に縮小して負荷抑制）へ描画。
  - `BarcodeDetector`（`qr_code` サポート時）を優先試行し、未対応環境では `paulmillr/qr` の `decodeQR({ width, height, data })` でデコード。
  - 有効な引き継ぎ JSON を検知した瞬間にカメラを即停止し、設定を保存・フォーム反映・接続確認＆同期を実行する。
  - 無関係な QR コードを読み取った場合は警告メッセージを表示しつつスキャンを継続する。
- **リソース解放**:
  - モーダルの閉じる操作、`close` イベント（Esc 等）、`visibilitychange`（バックグラウンド移行）、`pagehide` 時に必ず全 `MediaStreamTrack.stop()` と `video.srcObject = null` を実行する。
- **手動入力フォールバック（仕様 6.2 節）**:
  - カメラ非搭載 PC や権限拒否時・緊急時用に、同モーダル内に JSON 貼り付け用 `<textarea>` と「JSON から設定を取り込む」ボタンを常設する。

---

## 5. 検証方法

1. **自動テスト（`npm test`）**:
   - `tests/qrHandover.test.js` にて以下を検証し、既存 62 テストと合わせて全件パスを確認：
     - `serializeHandoverPayload()` / `parseHandoverPayload()` の正常系・`patExpiresAt` 省略・`v` 省略・不正バージョン・不正 JSON・不正 PAT／Owner／Repo 拒否
     - **QR 完全ラウンドトリップ検証**: 引き継ぎ JSON → `encodeQR(..., "raw")` → クワイエットゾーン付き RGBA `Uint8ClampedArray` 描画 → `decodeQR(...)` → `parseHandoverPayload()` で元の設定オブジェクトと完全一致すること
   - `tests/smoke.test.js` により現行 CSP（外部 CDN 不使用・`script-src 'self'`）が維持されていることを確認。
2. **実機・ブラウザ確認**:
   - **PC ブラウザ**: 設定画面から「スマホ連携用 QR コードを表示」を押し、QR コードとセキュリティ注意書きが表示されること（手持ちスマホのカメラ等で読み取れる品質であること）。
   - **スマホ実機 / PC カメラ**: アプリ内スキャナで PC 画面の QR コードを読み取り、設定保存→自動同期まで完了すること（注：`getUserMedia` は HTTPS または `http://localhost` が必要なため、スマホ実機テストは Phase 10 の GitHub Pages 配信後または HTTPS 環境で確認。ローカル確認時は手動 JSON 取り込み＋PC Web カメラで確認可能）。

---

## 6. 完了条件

- 事前承認を得た `paulmillr/qr` 最小ファイルが `html/js/vendor/qr/` に同梱され、外部 CDN・`package.json` 依存ゼロ・CSP 変更ゼロで動作すること。
- PC 側 QR 生成、スマホ側アプリ内カメラスキャン＋手動 JSON 入力が動作し、`npm test` が全件パスすること。
- 実装結果を `docs/walkthroughs/walkthrough_09_qr_handover.md` に記録すること。
