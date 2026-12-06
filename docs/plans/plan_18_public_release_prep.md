# 実装計画 18: 公開リポジトリ整備・`wpa` → `pwa` 統一・初見向けセットアップドキュメント整備（v1.3.4）

- 作成日時: 2026-12-06 14:18
- 最終更新日時: 2026-12-06 14:28（旧 `wpa` キー互換処理を削除、`LICENSE` 著作権者表記を `SAkira` に変更）
- 対象バージョン: `v1.3.3` → `v1.3.4`
- 仕様変更の有無: なし（公開準備・名称統一・ドキュメント整備のため `docs/spec_v_2_5.md` の機能仕様変更は不要）

---

## 1. 背景と目的

v1.3.3 までで実運用（PC＋iPhone PWA）に耐える機能・同期安全性・オフライン画像プリキャッシュが揃ったため、GitHub でのパブリック公開に向けたリポジトリ整備と、初見ユーザーが迷わず使い始められるドキュメント整備を行う。

あわせて、初期の仮称として残っていた `wpa` 表記を公開前に `pwa` へ統一し、公開後の破壊的変更（設定キーや DB 名変更）を防ぐ。

---

## 2. 実施内容

### 2.1 `wpa` → `pwa` 名称統一（旧 `wpa` 表記をコードから完全除去）
- `package.json`:
  - `"name"` を `"pwa-todo-app"`、`"version"` を `"1.3.4"` に更新し、`"license": "MIT"` および `"description"` を追加する。
- `html/js/storage/db.js`:
  - `DB_NAME` を `"pwa-todo-app"` に変更する。
- `html/js/storage/settings.js`:
  - `SETTINGS_STORAGE_KEY` を `"pwa-todo-app:github-settings"` に変更する（公開コードに旧キーを残さない方針とし、旧キーからの移行処理は入れない）。
- `html/sw.js` & `html/js/main.js`:
  - `CACHE_PREFIX` を `"pwa-todo-app-v"`、`CACHE_VERSION` / `APP_VERSION` を `"1.3.4"` に更新する（旧 `wpa` プレフィックスの互換処理も残さずクリーンに保つ）。
- `tests/pwa.test.js` & `tests/githubSyncSetup.test.js`:
  - 新キャッシュ名・新設定キーへテストを更新する。

### 2.2 テストデータの汎用化＆公開前セキュリティチェック
- `tests/` 配下（`conflictFallback.test.js`, `githubSyncSetup.test.js`, `pwa.test.js`, `qrHandover.test.js`, `syncEngine.test.js`）に残っているテスト用ダミー値 `sakira` / `sakisakira` / `private_todo_data` を汎用名（`example-user` / `my-todo-data`）へ統一する。
- 公開前チェックとして、全追跡ファイルに実トークン・実秘密情報・ローカル絶対パス・未追跡一時ファイルが混入していないことを最終スキャンする。

### 2.3 ライセンス追加と GitHub Pages 自動デプロイ設定
- リポジトリ直下に `LICENSE`（MIT License, Copyright (c) 2026 SAkira）を新規作成する（同梱の `paulmillr/qr` MIT ライセンスとも整合）。
- `.github/workflows/pages.yml` を追加し、`main` ブランチへの Push または手動トリガー（`workflow_dispatch`）で `html/` ディレクトリをそのまま GitHub Pages へ自動デプロイできるようにする。
  - Fork した初見ユーザーはリポジトリの **Settings → Pages → Source: GitHub Actions** を有効にするだけで自分専用 PWA を公開できる。

### 2.4 `README.md` の全面改訂（v1.3.4 最新化＋初見向けセットアップ手順）
Phase 10（`spec_v_2_4.md`）時点で止まっている `README.md` を v1.3.4 準拠へ全面更新し、初見ユーザーが迷わない構成に整備する：
1. **概要・コンセプト**: Local-First × Markdown + JPEG × ゼロビルド／ゼロ依存／外部 CDN ゼロ、なぜこの設計か。
2. **主な機能一覧（v1.3.4 時点の最新機能）**:
   - 双方向 GitHub 同期（ETag/304・直列 Push・CAS レース保護・非破壊コンフリクト解決・`groups.json` 復旧）
   - タスク管理（サブタスク・複数行メモ `> `・期限＆繰り返し分裂＋Undo・未来タスク折りたたみ・年別アーカイブ）
   - 添付画像（クライアント側 JPEG 圧縮・折りたたみトグル・オンライン同期時のオフライン用プリキャッシュ・ローカルキャッシュ GC）
   - モバイル PWA 最適化（2 画面フルスクリーン切替・タッチ対応 `≡` 並び替え・下部 1 行入力バー・アプリ内 QR コード引き継ぎ）
3. **クイックスタート（ステップバイステップ）**:
   - **Step 1: アプリの配置**（A: Fork＋GitHub Pages 自動デプロイ / B: 既存 Pages へ `html/` 手動コピー / C: ローカル起動 `python -m http.server 8000 -d html`）
   - **Step 2: データ保存用 Private リポジトリの作成**（必ず Private にすること、空リポジトリで OK なこと）
   - **Step 3: Fine-grained PAT の作成**（`Only select repositories` で対象 Private リポジトリのみ指定、`Contents: Read and write` のみ付与、有効期限登録で 7 日前からアプリ内予告が出る点）
   - **Step 4: アプリ初期設定とリポジトリ初期化**
   - **Step 5: スマホ PWA 化とアプリ内 QR 引き継ぎ**（iOS Safari / Android のホーム画面追加と注意点）
4. **保存されるデータ形式の例**（`groups.json`・`tasks/*.md`・`archive/`・`assets/` のサンプル）
5. **Microsoft To Do からの移行ガイドへの導線**（`tools/ms-todo-migrate/README.md`）
6. **ディレクトリ構成・テスト実行・開発ドキュメント（`docs/spec_v_2_5.md`, `docs/plans/`, `docs/walkthroughs/`）・ライセンス＆同梱ライブラリ帰属表記**

---

## 3. 変更対象ファイル

| ファイル | 変更内容 |
| :--- | :--- |
| `LICENSE` | 新規作成（MIT License） |
| `.github/workflows/pages.yml` | 新規作成（`html/` の GitHub Pages 自動デプロイワークフロー） |
| `README.md` | v1.3.4 準拠へ全面改訂（初見向け PAT・Pages・スマホ PWA セットアップ手順を整備） |
| `package.json` | `name` を `pwa-todo-app`、`version` を `1.3.4`、`license`・`description` を追加 |
| `html/js/storage/db.js` | `DB_NAME` を `"pwa-todo-app"` に更新 |
| `html/js/storage/settings.js` | `SETTINGS_STORAGE_KEY` を `"pwa-todo-app:github-settings"` に更新 |
| `html/js/main.js` | `APP_VERSION` を `"1.3.4"` に更新 |
| `html/sw.js` | `CACHE_PREFIX` を `"pwa-todo-app-v"`、`CACHE_VERSION` を `"1.3.4"` に更新 |
| `tests/*.test.js` | 新キー／新キャッシュ名の反映、ダミー名の汎用化 |

---

## 4. 検証計画・公開前の手動チェックリスト

### 自動検証
1. `npm test` で全テスト（`tests/pwa.test.js` のプリキャッシュ・バージョン整合・CSP 検査を含む）がパスすること。
2. `git grep` で実トークン・個人リポジトリ名・`html/` や `tests/` 内の `wpa` 残存がないことを確認すること。

### ユーザー側の公開前手動チェック（実装完了後に実施）
1. **自分の利用中端末のアップデート確認（初回セットアップ手順の実地確認も兼ねて）**:
   - 先に PC・スマホともに **「🟢 同期済み」** であることを確認してから v1.3.4 をデプロイする。
   - 更新後、PC で設定再入力 → スマホ PWA で QR スキャン引き継ぎを実際に通し、紹介記事向けのセットアップ手順確認も兼ねて動作検証する。
2. **データ用 Private リポジトリの改名（任意）**:
   - 改名する場合はリネーム後、アプリ設定画面の「リポジトリ名」を書き換えて「保存して接続確認」を実行する。
3. **公開リポジトリの用意**:
   - パターン A（既存リポジトリを `pwa-todo-app` 等へリネーム＆Public 化、事前に `git log` のメール確認）または パターン B（新規 Public リポジトリ作成）を選択して公開する。
4. **公開用スクリーンショット撮影（任意・おすすめ）**:
   - ダミーデータで PC / スマホ画面を撮影し、README と次のステップ 3（紹介記事）の両方で活用する。
