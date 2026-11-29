# Phase 9 実装報告: アプリ内 QR コード引き継ぎ（PC 生成＆スマホスキャン）

- 作成日時: 2026-11-29 16:24
- 対応計画書: `docs/plans/plan_09_qr_handover.md`
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 9）
- 対象仕様書: `docs/spec_v_2_4.md`（6.2）

---

## 1. 実装サマリー

事前承認いただいた軽量 Pure JS / ネイティブ ESM ライブラリ **`paulmillr/qr`（`qr@0.7.2`, commit `951806df842fb7c9214012a73b00e60b259243d3`）** の最小ファイルをリポジトリ内にベンダリング同梱し、外部 CDN・バンドラ・CSP 緩和なしで動作する端末間 QR 引き継ぎ機能を実装しました。

### 主な変更点

| 種別 | ファイルパス | 内容 |
|---|---|---|
| 新規 | `html/js/vendor/qr/index.js` | `qr@0.7.2` QR エンコーダ本体（依存ゼロ・ネイティブ ESM） |
| 新規 | `html/js/vendor/qr/decode.js` | `qr@0.7.2` QR デコーダ本体（`./index.js` のみ参照・Pure JS） |
| 新規 | `html/js/vendor/qr/LICENSE` | MIT ライセンス全文（上流 `LICENSE-MIT` より同梱） |
| 新規 | `html/js/vendor/qr/README.md` | バージョン・Git commit ID・取得元 URL・SRI・各ファイルの SHA-256 ハッシュ・更新手順を記録（案 A） |
| 新規 | `html/js/domain/handover.js` | 引き継ぎ用コンパクト JSON のシリアライズ・パース・バリデーション（`validateGitHubSettings` 再利用） |
| 新規 | `html/js/ui/qrHandoverModal.js` | PC 側 QR 生成（`<canvas>` 整数スケーリング描画＋閉じる時クリア＋JSON コピー）、スマホ側アプリ内カメラ制御（`getUserMedia` / 背面カメラ優先 / `playsinline` / `BarcodeDetector` → Pure JS デコーダ 2 段検出 / 確実なトラック解放）、手動 JSON コピペ取り込み |
| 新規 | `tests/qrHandover.test.js` | 引き継ぎペイロード検証、異常入力拒否、リアル長 PAT 入り JSON の QR エンコード → RGBA ピクセル化 → Pure JS デコード完全ラウンドトリップ、白紙フレーム安全性テスト（4 件） |
| 更新 | `html/index.html` | 設定モーダル内の端末間引き継ぎボタン、`#qr-export-dialog`（QR 表示＋PAT 取扱い注意）、`#qr-import-dialog`（カメラ QR スキャナ＋手動 JSON 入力）を追加 |
| 更新 | `html/css/app.css` | QR Canvas 表示枠、セキュリティ注意ボックス、カメラスキャナ枠＆ターゲットガイド、手動入力エリアのスタイルを追加 |
| 更新 | `html/js/ui/settingsModal.js` | QR 生成／取り込みボタン結線、取り込み設定の保存・フォーム反映・接続確認＆同期開始の共通化（`applyImportedSettings`） |
| 更新 | `html/js/main.js` | `qrHandoverModal` 結線、`pagehide` 時のカメラ自動停止、`APP_VERSION = "0.9.0"` 更新 |

---

## 2. 検証結果

### 自動テスト（`npm test`）

- 実行コマンド: `npm test`（`node --test`）
- 結果: **66 passed / 0 failed**（既存 62 件＋Phase 9 新規 4 件すべてパス）
- 確認事項:
  - 93 文字のリアル形式 Fine-grained PAT を含む引き継ぎ JSON が、同梱 `encodeQR` → RGBA バッファ → 同梱 `decodeQR` → `parseHandoverPayload` で 1 文字の欠損もなく復元されること（所要 ~22ms）
  - `index.html` の厳格な CSP（`script-src 'self'` 等・外部 CDN 不使用）が一切緩和されず維持されていること（`tests/smoke.test.js` パス）
  - `package.json` のランタイム依存・dev 依存ゼロを維持し、`tmp/` に一時ファイルが残っていないこと

---

## 3. 手元ブラウザ・実機での確認ポイント

1. **PC 側（QR コード表示）**:
   - ヘッダーの `⚙`（設定）を開き、「スマホ連携用 QR コードを表示」をクリック。
   - ブラウザ内のみで生成された鮮明な QR コードと PAT 取扱い注意書きが表示され、モーダルを閉じると Canvas がクリアされること。
2. **手動 JSON 取り込み（ローカル検証）**:
   - 「設定 JSON をコピー」でコピーし、別ブラウザまたはシークレットウィンドウで `http://localhost:8000` を開いて `⚙` →「QR スキャン / JSON 取り込み」→ 手動入力欄へ貼り付けて「JSON から設定を取り込む」を押下。
   - 設定が保存され、自動的に接続確認と同期が走りタスク一覧が復元されること。
3. **アプリ内カメラ QR スキャン**:
   - PC に Web カメラがある場合、`http://localhost:8000` で「カメラを起動してスキャン」を押すとカメラ映像がモーダル内に表示され、モーダルを閉じるとカメラランプ（トラック）が即座に消灯すること。
   - スマホ実機（iOS PWA / Android PWA）での背面カメラ読み取りは、HTTPS 配信（Phase 10 後の GitHub Pages 等）で最終確認可能。
