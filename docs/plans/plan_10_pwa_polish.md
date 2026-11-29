# Phase 10 実装計画: PWA 仕上げ・オフライン完全対応・総合検証

- 作成日時: 2026-11-29 16:50
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 10）
- 対象仕様書: `docs/spec_v_2_4.md`（1, 2, 6.1, 6.2）
- 想定実装報告先: `docs/walkthroughs/walkthrough_10_pwa_polish.md`

---

## 1. 目的

GitHub Pages への本番配信および PC / iPhone / Android 実機での PWA 運用に向けた最終仕上げを行う。

1. **Service Worker による完全オフライン対応＆安全な更新体験**：アプリ本体（HTML / CSS / JS / 同梱 QR ライブラリ / アイコン）をバージョン単位で一括プリキャッシュし、完全オフライン状態でもホーム画面アイコンから即起動できるようにする。あわせて新バージョン配信時の更新通知バナーを実装する。
2. **PWA アイコン・マニフェスト・iOS メタタグの完備**：iOS ホーム画面用の PNG アイコン（180×180）および Android / デスクトップ PWA インストール要件を満たす PNG アイコン（192×192, 512×512）を整備する。
3. **総合自動検証＆ドキュメント整備**：プリキャッシュ漏れ検査・SW 通信素通り検査（`api.github.com` 非キャッシュ）・セキュリティ静的検査（`innerHTML` / `eval` 不使用）・オフライン編集〜オンライン復帰同期の通しシナリオテストを追加し、デプロイ手順を含む `README.md` を整備する。

※ 仕様書 8 章のオプション拡張（効果音、今日の予定ビュー、キーボードショートカット）はロードマップ通り本フェーズに含めず、`FUTURE_PLANS.md` に整理済みのため必要時に別計画とする。

---

## 2. 設計方針

1. **モジュール整合性を守るバージョン一括プリキャッシュ（Cache-First）**
   - 本アプリはバンドラなしの ES Modules 構成のため、ファイル単位で新旧バージョンが混在する事故を防ぐべく、`install` 時に全アプリ本体アセットを同一 `CACHE_NAME`（`wpa-todo-app-v1.0.0`）へ一括プリキャッシュする。
   - `activate` 時に古いバージョンのキャッシュをすべて削除する。
   - 新バージョンの Service Worker が待機（`waiting`）状態になった場合、画面上部バナーに「🔄 新しいバージョンが利用可能です［更新する］」を表示し、ユーザー操作で `SKIP_WAITING` → 自動リロードして安全に切り替える（初回インストール時はバナーを出さず即有効化）。
2. **GitHub API 通信および他サブディレクトリの完全非干渉**
   - `https://api.github.com` など別オリジンへのリクエスト、および `GET` 以外のメソッド（`PUT`, `DELETE` 等）は Service Worker で一切インターセプトせず素通りさせる（PAT 付き API 通信や `ETag` / `304` 制御への干渉と秘密情報キャッシュを完全に防止）。
   - `self.registration.scope` 外のパスも素通りさせ、GitHub Pages のサブディレクトリ配信時に同一ドメインの別ページへ影響を与えない。
3. **依存ゼロでの PNG アイコン生成**
   - `html/icons/icon.svg` と同一デザイン（青 `#2563eb` 背景＋白チェックマーク）の `icon-180.png`, `icon-192.png`, `icon-512.png` を Node.js 標準の `node:zlib` のみを用いた一時スクリプト（`tmp/` で実行後削除）で生成し、`html/icons/` に配置する。
4. **バージョン整合の自動保証**
   - `html/js/main.js` の `APP_VERSION` と `html/sw.js` の `CACHE_VERSION` を `"1.0.0"` で統一し、自動テストで両者の一致と `html/` 全実行アセットのプリキャッシュ網羅性を常に検証する。

---

## 3. 作成・更新ファイル一覧

### 新規作成（5 ファイル）

| ファイルパス | 役割 |
|---|---|
| `html/icons/icon-180.png` | iOS Safari / ホーム画面追加（`apple-touch-icon`）用 PNG アイコン（180×180） |
| `html/icons/icon-192.png` | Android / デスクトップ PWA マニフェスト用 PNG アイコン（192×192） |
| `html/icons/icon-512.png` | PWA スプラッシュ・インストール用高解像度 PNG アイコン（512×512） |
| `tests/pwa.test.js` | プリキャッシュ網羅性・`APP_VERSION` と `CACHE_VERSION` 一致・SW ルーティング（`api.github.com` / 非 GET / scope 外素通り）・PNG IHDR 検証・セキュリティ静的検査・オフライン編集〜復帰同期の総合 E2E テスト |
| `README.md` | プロジェクト概要、ディレクトリ構成、ローカル起動＆テスト方法、GitHub Pages への配信手順（`html/` 配置）、Private リポジトリ＆Fine-grained PAT 設定手順 |

### 更新（4 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/sw.js` | 全実行アセットの相対パスプリキャッシュ、バージョン管理＆旧キャッシュ削除、スコープ内 Cache-First＋オフラインナビゲーションフォールバック（`./index.html`）、`api.github.com`・非 GET・スコープ外の素通り、`SKIP_WAITING` メッセージ対応 |
| `html/manifest.webmanifest` | `icon-192.png` (`any`)・`icon-512.png` (`any maskable`)・`icon.svg` のアイコン定義を追加 |
| `html/index.html` | `<link rel="apple-touch-icon" sizes="180x180" href="./icons/icon-180.png">` および `<meta name="apple-mobile-web-app-title" content="ToDo">` を追加（厳格 CSP は維持） |
| `html/js/main.js` | `APP_VERSION = "1.0.0"` へ更新、`registerServiceWorker()` を拡張して新バージョン待機検知時にバナー表示→`SKIP_WAITING`→リロードする更新フローを結線 |

---

## 4. 詳細仕様

### 4.1 Service Worker（`html/sw.js`）
- **キャッシュ名**: `const CACHE_VERSION = "1.0.0";` / `const CACHE_NAME = \`wpa-todo-app-v${CACHE_VERSION}\`;`
- **プリキャッシュ一覧（`PRECACHE_ASSETS`）**:
  - `./`、`./index.html`、`./manifest.webmanifest`
  - `./icons/icon.svg`、`./icons/icon-180.png`、`./icons/icon-192.png`、`./icons/icon-512.png`
  - `./css/reset.css`、`./css/app.css`
  - `./js/` 配下の全 `.js` モジュール（`domain/*`, `storage/*`, `sync/*`, `ui/*`, `vendor/qr/index.js`, `vendor/qr/decode.js`, `main.js`）
- **`install` イベント**:
  - `caches.open(CACHE_NAME)` して `cache.addAll(PRECACHE_ASSETS)` を完了させる。
  - 初回インストール（アクティブな旧クライアントなし）時は即時有効化、既存利用中の更新時は `SKIP_WAITING` メッセージ受信で `self.skipWaiting()` を実行し、操作中の意図しない画面切替を防ぐ。
- **`activate` イベント**:
  - `wpa-todo-app-v*` プレフィックスのうち現行 `CACHE_NAME` 以外のキャッシュをすべて削除し、`self.clients.claim()` を実行。
- **`fetch` イベント**:
  1. `request.method !== "GET"` → 素通り（return）。
  2. `url.origin !== self.location.origin`（`https://api.github.com` を含む全外部通信）→ 素通り。
  3. `!url.href.startsWith(self.registration.scope)`（同一オリジン内の別サブディレクトリ）→ 素通り。
  4. `request.mode === "navigate"`（画面遷移・PWA 起動）→ キャッシュの `./index.html` 優先（またはネットワーク失敗時 `./index.html` フォールバック）によりオフライン起動を 100% 保証。
  5. その他スコープ内 GET 静的アセット → `caches.match(request, { ignoreSearch: false })` でキャッシュヒット時は即返却、未ヒット時のみ `fetch(request)`（`200 OK` の基本レスポンスのみキャッシュ保存）。

### 4.2 更新通知フロー（`html/js/main.js`）
- `registerServiceWorker(nav, { onUpdateAvailable })`:
  - `registration.waiting` がすでに存在し、かつ `nav.serviceWorker.controller` がある場合 → `onUpdateAvailable(registration)` を通知。
  - `registration.addEventListener("updatefound", ...)` で `installing` ワーカーが `installed` に到達した際、`nav.serviceWorker.controller` があれば（＝初回ではなくアップデート時）`onUpdateAvailable(registration)` を通知。
  - バナーの「更新する」ボタン押下で `waiting.postMessage({ type: "SKIP_WAITING" })` を送信し、`controllerchange` 発火時に 1 回だけ `window.location.reload()` を実行する。

---

## 5. 検証方法

1. **自動テスト（`npm test`）**:
   - `tests/pwa.test.js` および既存 66 テストすべてがパスすることを確認：
     - `html/` 配下の全実行アセットが `html/sw.js` の `PRECACHE_ASSETS` に漏れなく登録されていること
     - `APP_VERSION`（`main.js`）と `CACHE_VERSION`（`sw.js`）が一致していること
     - `html/sw.js` が `https://api.github.com`・非 GET・スコープ外パスを素通りさせること
     - `icon-180.png`, `icon-192.png`, `icon-512.png` が有効な PNG で規定サイズであること
     - アプリ自作 JS に `innerHTML`・`eval(`・`new Function` が存在しないこと
     - **総合シナリオテスト**: オフライン状態でのタスク追加・繰り返し完了分裂・画像添付・アーカイブ実行 → オンライン復帰時の直列 Push（画像→タスク→アーカイブ→キャッシュ GC）→ `synced` 復帰までが一貫して成功すること
2. **手元ブラウザ・実機 PWA 確認**:
   - DevTools → **Application → Service Workers / Cache Storage / Manifest** で、エラーなく登録・プリキャッシュ・マニフェスト認識されること。
   - DevTools → **Network → Offline** 状態でブラウザをリロードしてもアプリが起動し、タスク追加・画像添付・チェック操作ができ、Online 復帰で GitHub へ自動同期されること。
   - GitHub Pages（HTTPS）へ `html/` を配信後、iPhone / Android で「ホーム画面に追加」→ PWA 起動 → アプリ内 QR スキャンで PC から設定引き継ぎができること。

---

## 6. 完了条件

- 新規 5 ファイル・更新 4 ファイルが計画通りに実装され、`npm test` が全件パスすること。
- 外部依存ゼロ・外部 CDN ゼロ・厳格 CSP 維持・`innerHTML` 不使用が確認されていること。
- 実装結果を `docs/walkthroughs/walkthrough_10_pwa_polish.md` に記録すること。
