# Local-First ToDo PWA (GitHub Sync)

個人の長期運用を前提とした、**Local-First / GitHub Private リポジトリ同期型 ToDo アプリ（PWA）**です。  
データはすべて人間が読めるプレーンテキスト（Markdown + `groups.json`）と圧縮 JPEG として自身の GitHub Private リポジトリへ保存し、オフライン環境でも閲覧・編集・画像添付・アーカイブ操作を完結できます。

## 主な特徴

- **ゼロビルド・ゼロ依存・外部 CDN 不使用**：素の JavaScript（ES Modules）＋ HTML / CSS で構成。`html/` 配下をそのまま任意の静的ホスティング（GitHub Pages 等）へ置くだけで動作します（サブディレクトリ配信対応）。
- **完全オフライン対応（IndexedDB + Service Worker）**：アプリ本体を Service Worker でプリキャッシュし、圏外でも起動・編集・画像添付が可能。オンライン復帰時に自動同期します。
- **GitHub Private リポジトリ直結同期**：
  - `Git Trees API` + `ETag`（`304 Not Modified`）による省通信差分検知
  - 単一ミューテックス排他制御＋厳格な直列 Push（画像 → タスク → `groups.json` → 年別アーカイブ）
  - 非破壊コンフリクトマージ（`## ⚠️ 競合した変更` 警告枠＋「解決済み」ボタン）および `groups.json` 破損時の安全フォールバック＆復旧モーダル
- **繰り返しタスク＆未来タスク折りたたみ**：完了時の即時分裂＋5 秒 Undo トースト、月末丸め、事前表示日数設定。
- **アプリ内 QR コード引き継ぎ**：ブラウザ内 QR 生成＆アプリ内カメラ QR スキャン（iOS PWA ストレージ分離対策）＋手動 JSON コピペ対応。

## ディレクトリ構成

```text
.
├── html/                    # 静的配信ファイル一式（このまま GitHub Pages へ配置可能）
│   ├── index.html           # 厳格 CSP / PWA メタタグ
│   ├── manifest.webmanifest # PWA マニフェスト
│   ├── sw.js                # オフラインプリキャッシュ Service Worker
│   ├── icons/               # SVG & PNG アイコン（180 / 192 / 512px）
│   ├── css/                 # リセット & レスポンシブスタイル
│   └── js/
│       ├── main.js          # エントリポイント
│       ├── domain/          # 純粋ロジック（Markdown / groups / recurrence / merge / assets / handover）
│       ├── storage/         # IndexedDB / todoStore / settings / JPEG 圧縮パイプライン
│       ├── sync/            # GitHub REST API クライアント / bootstrap / syncEngine / syncScheduler
│       ├── ui/              # サイドバー / タスク一覧 / 設定 / フォールバック / QR 引き継ぎ
│       └── vendor/qr/       # 同梱 QR ライブラリ（paulmillr/qr 0.7.2, MIT）
├── tests/                   # Node.js 標準 node:test 単体・結合テスト
├── docs/                    # 仕様書（spec_v_2_4.md）・フェーズ別計画＆実装報告書
└── package.json             # テスト実行用スクリプトのみ（依存ゼロ）
```

## ローカル起動・テスト

要件: Node.js 20+（テスト実行用）、任意の静的 HTTP サーバー

```bash
# 単体・結合テスト実行（依存インストール不要）
npm test

# ローカル動作確認例（html/ をルートにして配信）
python -m http.server 8000 -d html
# ブラウザで http://localhost:8000 を開く
```

## GitHub Pages へのデプロイ

1. 配信用の Public リポジトリ（または既存 GitHub Pages リポジトリのサブディレクトリ、例: `/todo/`）を用意します。
2. `html/` フォルダの中身（`index.html`, `sw.js`, `manifest.webmanifest`, `css/`, `js/`, `icons/`）をそのままコピーして Push します（すべて相対パス `./` 構成のためパス書き換え不要です）。
3. 配信先 URL（HTTPS）をブラウザで開きます。

## 初期設定（Private データリポジトリ＆Fine-grained PAT）

1. タスク保存専用の **GitHub Private リポジトリ** を作成します（空リポジトリのままで OK）。
2. GitHub の **Settings → Developer settings → Personal access tokens → Fine-grained tokens** から新規トークンを作成します：
   - **Repository access**: `Only select repositories` → 上記 Private リポジトリのみ指定
   - **Repository permissions**: `Contents` を **`Read and write`** のみ許可（その他は不要）
3. アプリ右上の `⚙`（設定）から Owner / Repo / Branch / PAT / PAT 有効期限日を入力し、「保存して接続確認」を押します。空リポジトリの場合は初期セットアップ確認ダイアログが表示され、`tasks/0001_inbox.md` と `groups.json` が自動生成されます。
4. スマホではブラウザから「ホーム画面に追加」で PWA として起動し、PC 側の設定画面「スマホ連携用 QR コードを表示」をスマホ側 PWA の「QR スキャン」で読み取るだけで設定を引き継げます。

## 仕様・同梱ライセンス

- 詳細仕様書: [docs/spec_v_2_4.md](docs/spec_v_2_4.md)
- 同梱サードパーティライブラリ: `qr` (`paulmillr/qr` v0.7.2, MIT License) — 詳細は [html/js/vendor/qr/README.md](html/js/vendor/qr/README.md) を参照してください。
