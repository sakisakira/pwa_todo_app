# Phase 1 実装計画: プロジェクト基盤・設計骨子・テスト環境整備

- 作成日時: 2026-11-28 10:46
- 最終更新日時: 2026-11-28 11:02（配信用静的ファイル一式を `html/` 配下へ集約する方針に変更。経緯: `docs/review_histories/review_01_html_directory_structure.md`）
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 1）
- 対象仕様書: `docs/spec_v_2_3.md`（1, 2, 6.2）
- 想定実装報告先: `docs/walkthroughs/walkthrough_01_foundation.md`

---

## 1. 目的

素の JavaScript（ES Modules）＋ 静的 HTML / CSS のビルド不要構成で、専用リポジトリや既存 GitHub Pages の任意ディレクトリへそのままコピーして運用できる自己完結型（`html/` 集約）のプロジェクト骨格・厳格な CSP・依存ゼロの単体テスト環境を整える。

---

## 2. 設計方針

1. **配信用静的ファイルの `html/` 集約（自己完結・コピー運用対応）**
   - 運用時は専用リポジトリまたは既存の GitHub Pages ディレクトリへコピーして公開する前提とする。
   - 公開に必要なファイル（`index.html`, `manifest.webmanifest`, `sw.js`, `icons/`, `css/`, `js/`）はすべて `html/` 配下に集約し、`html/` の外を参照しない。
   - `docs/`, `tests/`, `package.json`, `AI_RULES.md` などの開発・管理用ファイルと明確に分離する。
2. **ビルド不要・相対パス徹底**
   - 既存の GitHub Pages の任意サブパス（例: `https://{user}.github.io/todo/`）にコピーしても設定変更なしで動作するよう、`html/` 内のパスはすべて相対パス（`./...`）で統一する。
3. **外部依存ゼロ（`package.json` はモジュール設定とテスト実行のみ）**
   - ブラウザの `<script type="module">` と Node.js（確認済み: `v24.13.0`）の組み込みテストランナー `node:test` で同じ `.js` ファイルをそのままインポートできるよう、`package.json` に `"type": "module"` と `"scripts": { "test": "node --test" }` のみを記述する。`dependencies` / `devDependencies` は一切追加しない。
4. **厳格な CSP と外部 CDN 不使用**
   - `html/index.html` の `<meta http-equiv="Content-Security-Policy">` で実行元・通信先を制限し、インラインスクリプトやインラインスタイルを使用しない。
   - Phase 1 時点の CSP 設定:
     ```text
     default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.github.com; img-src 'self' blob: data:; media-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self';
     ```
5. **レイヤー分離の前提**
   - 今後のフェーズで `html/js/domain/`（純粋ロジック）、`html/js/storage/`（IndexedDB / localStorage）、`html/js/sync/`（GitHub API / 同期）、`html/js/ui/`（画面描画）へ分離する前提とする。
   - Phase 1 では変更量を抑えるため、実際に使用するファイルのみ作成する。
6. **コーディング規約**
   - コード内のコメントはすべて英語で記述する（`AI_RULES.md` 準拠）。

---

## 3. 作成ファイル一覧

```text
wpa_todo_app/
├── .gitignore
├── package.json
├── html/
│   ├── index.html
│   ├── manifest.webmanifest
│   ├── sw.js
│   ├── icons/
│   │   └── icon.svg
│   ├── css/
│   │   ├── reset.css
│   │   └── app.css
│   └── js/
│       └── main.js
└── tests/
    └── smoke.test.js
```

| ファイルパス | 役割 |
|---|---|
| `.gitignore` | `tmp/`、OS 生成ファイル（`.DS_Store`, `Thumbs.db`）、エディタ一時ファイル等の除外 |
| `package.json` | `"type": "module"` と `node --test` 実行スクリプトのみ定義（外部依存なし） |
| `html/index.html` | アプリエントリーポイント。CSP `<meta>`、PWA 用メタタグ、ヘッダー・サイドバー・メイン領域のアプリシェル骨格 |
| `html/manifest.webmanifest` | PWA 最小マニフェスト（`display: standalone`, 相対 `start_url` / `scope`, アイコン参照） |
| `html/icons/icon.svg` | 初期 PWA アイコン（軽量な SVG ファイル） |
| `html/sw.js` | Service Worker の最小骨格（ライフサイクル骨子のみ。プリキャッシュ戦略は Phase 10 で本実装） |
| `html/css/reset.css` | 最小リセット、CSS カスタムプロパティ（配色・余白・ブレークポイント用トークン） |
| `html/css/app.css` | レスポンシブなアプリシェルレイアウト（PC 2ペイン / モバイル ドロワー切替、ヘッダー、ステータスバッジ枠） |
| `html/js/main.js` | 最小エントリーポイント（アプリバージョン定数、モバイルメニュー開閉、Service Worker 登録準備） |
| `tests/smoke.test.js` | テスト基盤の動作確認および `html/index.html` の CSP・相対パス・`html/manifest.webmanifest` の基本チェック |

---

## 4. 画面骨格（Phase 1 で配置する領域）

Phase 3 以降の UI 実装の土台として、以下のセマンティックな領域を `html/index.html` に配置する。

- **トップヘッダー（`<header>`）**
  - モバイル用グループ一覧開閉ボタン（メニューボタン）
  - アプリタイトル
  - 同期ステータスバッジ表示枠（初期状態: オフライン／未設定プレースホルダ）
  - 手動リロードボタン枠（Phase 7 で有効化）
  - 設定ボタン枠（Phase 6 で有効化）
- **警告バナー表示領域**（PAT 期限予告・競合通知・`groups.json` エラー通知用、初期は非表示）
- **2ペイン本体（`<div class="app-body">`）**
  - サイドバー（`<aside>`）: グループ一覧表示領域＋グループ追加ボタン枠
  - メインエリア（`<main>`）: 選択中グループヘッダー（グループ名＋`ID: ...` 表示枠）、タスク一覧領域
- **トースト通知領域**（Phase 4 の Undo トースト等で使用、初期は空）

---

## 5. 検証方法

1. `npm test`（`node --test`）を実行し、`tests/smoke.test.js` がパスすることを確認する。
   - `html/js/main.js` が ESM として正常に読み込めること
   - `html/index.html` に仕様通りの CSP ポリシーと外部 CDN 非参照・相対パス参照が守られていること
   - `html/manifest.webmanifest` が有効な JSON で相対パスになっていること
2. `git status` で不要な一時ファイルがリポジトリに含まれていないことを確認する。

---

## 6. 完了条件

- 上記 10 ファイルが作成され、`npm test` が全件パスしていること。
- `html/` 配下が外部ディレクトリを参照しない自己完結構成であること。
- 外部パッケージ依存および外部 CDN 参照がゼロであること。
- 実装結果・意図を `docs/walkthroughs/walkthrough_01_foundation.md` に記録すること。
