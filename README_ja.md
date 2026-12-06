# Local-First ToDo PWA (GitHub Sync)

**Language:** [English](README.md) | **日本語**

個人の長期運用を前提とした、**Local-First / GitHub Private リポジトリ同期型 ToDo アプリ（PWA）**です。  
タスクは人間がそのまま読める **Markdown + `groups.json`**、添付画像は **軽量 JPEG** として自分の GitHub Private リポジトリに保存します。

独自バックエンドサーバーも外部データベースも不要で、ブラウザと自分の GitHub リポジトリだけで完結します。アプリ本体は **ゼロビルド・ゼロ依存・外部 CDN 不使用** の素の JavaScript（ES Modules）＋ HTML / CSS で構成されており、`html/` フォルダを静的ホスティングへ置くだけで PC・スマホ（iOS / Android PWA）のどちらでも動作します。

---

## 主な特徴

- **ベンダーロックイン回避（オープンなプレーンテキスト保存）**
  - すべてのデータは自分の GitHub Private リポジトリ内に標準的な Markdown と JPEG として保存されます。万一アプリを使わなくなってもテキストエディタや GitHub 上からそのまま閲覧・編集できます。
- **完全オフライン対応（IndexedDB + Service Worker）**
  - アプリ本体を Service Worker でバージョン管理プリキャッシュし、圏外や機内モードでも起動・閲覧・タスク編集・画像添付・アーカイブ操作が可能です。
  - アクティブなタスクに添付されたリモート画像もオンライン同期時に IndexedDB へ自動プリキャッシュされるため、別端末で貼った写真もオフラインで表示できます。
- **安全な双方向 GitHub 同期**
  - `Git Trees API` + `ETag`（`304 Not Modified`）による省通信差分検知
  - 単一ミューテックス排他制御＋厳格な直列 Push（画像 → タスク → `groups.json` → 年別アーカイブ）
  - 連続入力時の CAS（Compare-And-Swap）競合保護により、Push 中の追加入力も取りこぼさない設計
  - 複数端末のオフライン編集が衝突してもデータを消さない非破壊マージ（`## ⚠️ 競合した変更` 警告枠＋「解決済み」ボタン）
  - 手編集による `groups.json` 破損時もローカルキャッシュを保護し、GitHub 編集リンク付きフォールバックから安全に復旧可能
- **日常使いしやすいタスク機能**
  - グループ管理（作成・リネーム・並び替え・グループ間タスク移動）
  - サブタスク、複数行メモ（`> ` 構文・`📝 メモ` トグル展開）
  - 繰り返しタスク（`daily` / `weekly` / `monthly` / `yearly` / `after-Nd`・月末丸め・完了時即時分裂＋5 秒 Undo）と未来タスク折りたたみ（事前表示日数の変更可）
  - 画像添付（クライアント側 JPEG リサイズ圧縮・`🖼 画像 (N)` 折りたたみ表示・拡大プレビュー・不要ローカルキャッシュの自動 GC）
  - 完了済みタスクの年別アーカイブ（`archive/{groupId}_{year}.md`）
- **スマホ PWA 最適化＆アプリ内 QR 引き継ぎ**
  - PC は 2 ペイン、スマホ（幅 768px 以下）はグループ一覧／タスク一覧のフルスクリーン 2 画面切替
  - タッチ対応の `≡` ハンドル並び替え、下部固定 1 行入力バー（`📅` 期限トグル）、`…` コンパクトメニュー、iOS Safe Area 対応
  - iOS Safari PWA 特有のストレージ分離問題を回避する **ブラウザ内 QR 生成＋アプリ内カメラ QR スキャン**（PAT 含む設定をワンアクションでスマホへ引き継ぎ）
- **Microsoft To Do 移行ツール同梱**
  - 既存の Microsoft To Do データを変換してそのまま取り込める CLI ツールを [tools/ms-todo-migrate/](tools/ms-todo-migrate/README.md) に同梱しています。

---

## クイックスタート（初見向けセットアップ手順）

アプリ本体（静的サイト）とデータ保存先（自分の Private リポジトリ）は分離されています。  
以下の 5 ステップで使い始められます。

### Step 1: アプリを配信する（3 つの方法から選択）

#### 方法 A: このリポジトリを Fork して GitHub Pages で自動公開（おすすめ）
1. このリポジトリを自分の GitHub アカウントへ **Fork** します。
2. Fork 先リポジトリの **Settings → Pages** を開き、**Build and deployment → Source** で **`GitHub Actions`** を選択します（下に表示される `Static HTML` 等の **Configure** ボタンは押さなくて OK です。専用ワークフロー `.github/workflows/pages.yml` がすでに同梱されています）。
3. リポジトリ**上部の `Actions` タブ**（Settings 画面の左メニューではなくページ上部のタブ。初回 Fork 時はワークフロー有効化ボタンを押してください）を開き、左一覧から **`Deploy PWA to GitHub Pages`** → **`Run workflow`** を実行（または `html/` 配下を変更して Push）すると、`https://<あなたのユーザー名>.github.io/<リポジトリ名>/` でアプリが公開されます。

#### 方法 B: 既存の GitHub Pages や任意の静的サーバーへ手動配置
- `html/` フォルダの中身（`index.html`, `sw.js`, `manifest.webmanifest`, `css/`, `js/`, `icons/`）をそのままコピーして配置します。
- すべて相対パス（`./`）構成のため、`/todo/` のようなサブディレクトリ配下でも書き換え不要で動作します。

#### 方法 C: ローカル PC で試す
```bash
# html/ をルートにして任意の静的 HTTP サーバーを起動
python -m http.server 8000 -d html
# ブラウザで http://localhost:8000 を開く
```
※ `localhost` はセキュアコンテキスト扱いとなるため、ローカルでも Service Worker やオフライン動作を確認できます。

---

### Step 2: データ保存用 Private リポジトリを作成する

1. GitHub でタスク保存専用の新しいリポジトリを作成します（例: `my-todo-data`）。
2. 公開範囲は **必ず `Private`** を選択してください。
3. README や `.gitignore` を追加しない**空リポジトリのまま**で構いません（アプリの初回接続時に自動で初期ファイルを生成できます）。

---

### Step 3: Fine-grained PAT（最小権限トークン）を発行する

1. GitHub の **Settings → Developer settings → Personal access tokens → Fine-grained tokens** を開き、**Generate new token** を押します。
2. 以下のように最小限の権限だけを設定します：
   - **Expiration**: 任意の有効期限（例: 90 日〜1 年）
   - **Repository access**: **`Only select repositories`** を選び、Step 2 で作成した **データ保存用 Private リポジトリのみ** を指定
   - **Repository permissions**: **`Contents`** を **`Read and write`** に設定（それ以外の権限はすべて `No access` のままで不要）
3. 生成された `github_pat_...` トークンをコピーします。

> **セキュリティメモ**: トークンはお使いのブラウザの `localStorage` にのみ保存され、通信先は `https://api.github.com` のみです（厳格な CSP により外部スクリプト・外部ドメイン通信を遮断しています）。また、アプリ設定に PAT 有効期限日を登録しておくと、期限の 7 日前から画面上部に更新予告バナーが表示されます。

---

### Step 4: アプリ初期設定とリポジトリ初期化

1. 配信したアプリ URL を PC ブラウザで開き、右上の **`⚙`（設定）** を押します。
2. 以下を入力して **「保存して接続確認」** を押します：
   - **Owner**: あなたの GitHub ユーザー名
   - **リポジトリ名**: Step 2 で作成した Private リポジトリ名
   - **ブランチ名**: `main`（既定ブランチ名に合わせてください）
   - **Fine-grained PAT**: Step 3 で発行したトークン
   - **PAT 有効期限日（任意）**: 期限の 7 日前予告を使いたい場合に入力
3. 空リポジトリの場合は「リポジトリの初期セットアップ」ダイアログが表示されるので **「初期化する」** を押します。`tasks/0001_inbox.md` と `groups.json` が自動生成され、同期が始まります。

---

### Step 5: スマホ PWA 化と QR コード引き継ぎ（iPhone / Android）

1. スマホのブラウザ（iPhone は **Safari**、Android は **Chrome**）でアプリ URL を開きます。
2. ブラウザメニューから **「ホーム画面に追加」** を実行し、ホーム画面のアイコンからアプリを起動します。
   - PWA のため、ホーム画面から起動するとブラウザのアドレスバー等が消え、ネイティブアプリのように独立した全画面で快適に操作できます（PC の Chrome / Edge でもアドレスバーの「アプリをインストール」から同様に独立ウィンドウ化できます）。
3. PC 側の設定画面（`⚙`）で **「スマホ連携用 QR コードを表示」** を押します。
4. スマホ PWA 側の設定画面（`⚙`）で **「QR スキャン / JSON 取り込み」→「カメラを起動してスキャン」** を押し、PC 画面の QR コードを読み取ります。
   - カメラが使えない場合は JSON の手動コピペ取り込みも利用できます。
   - **注意**: QR コードには PAT が含まれるため、スクリーンショット保存や第三者への共有は行わないでください。

---

## 保存されるデータ形式の例

データ用 Private リポジトリ内には以下のようなファイル構成で保存されます。

```text
my-todo-data/
├── groups.json                    # グループ一覧・表示順・採番カウンタ
├── tasks/
│   ├── 0001_inbox.md              # 各グループのアクティブタスク
│   └── 0002_shopping.md
├── archive/
│   └── 0001_inbox_2026.md         # 完了済みタスクの年別アーカイブ
└── assets/
    └── 20261205_a1b2c3.jpg        # 圧縮済み添付画像（JPEG）
```

`tasks/0002_shopping.md` の記述例：

```markdown
# 買い物

- [ ] 牛乳を買う `due:2026-12-10` `repeat:weekly`
  > いつも買っている低脂肪タイプ
  - [ ] 賞味期限を確認する
  - ![パッケージメモ](../assets/20261205_a1b2c3.jpg)
- [x] 洗剤を補充する `done:2026-12-05`
```

> **アーカイブ済みタスクの閲覧・復活について**: アーカイブしたタスクは `archive/{groupId}_{year}.md` へ移動し、日常の動作を軽く保つためアプリ UI 上からは表示しない設計です。Git に保存された素の Markdown なので、過去タスクを見返したいときは GitHub 上（またはローカル clone）で直接閲覧でき、復活させたい場合は該当タスクの行を `tasks/{groupId}.md` へ手動でコピー＆ペースト（コミット）すれば次回同期時にアプリへ戻ります。

詳細な構文・同期仕様は [docs/spec_v_2_5.md](docs/spec_v_2_5.md) を参照してください。

---

## Microsoft To Do からのデータ移行

Microsoft To Do をお使いの場合は、同梱の移行ツールでリスト・タスク・サブタスク・期限・繰り返し・メモ・添付画像を一括変換して取り込めます。  
手順の詳細は [tools/ms-todo-migrate/README.md](tools/ms-todo-migrate/README.md) を参照してください。

---

## ディレクトリ構成・テスト

```text
.
├── .github/workflows/pages.yml  # html/ を GitHub Pages へ自動デプロイする Workflow
├── html/                        # 静的配信ファイル一式（ゼロビルド・相対パス構成）
│   ├── index.html               # 厳格 CSP / PWA メタタグ
│   ├── manifest.webmanifest     # PWA マニフェスト
│   ├── sw.js                    # バージョン管理プリキャッシュ Service Worker
│   ├── icons/                   # SVG & PNG アイコン（180 / 192 / 512px）
│   ├── css/                     # リセット & レスポンシブスタイル
│   └── js/
│       ├── main.js              # エントリポイント
│       ├── domain/              # 純粋ロジック（Markdown / groups / recurrence / merge / assets / handover）
│       ├── storage/             # IndexedDB / todoStore / settings / JPEG 圧縮パイプライン
│       ├── sync/                # GitHub REST API クライアント / bootstrap / syncEngine / syncScheduler
│       ├── ui/                  # サイドバー / タスク一覧 / タッチ並び替え / 設定 / 復旧 / QR 引き継ぎ
│       └── vendor/qr/           # 同梱 QR ライブラリ（paulmillr/qr 0.7.2, MIT）
├── tools/ms-todo-migrate/       # Microsoft To Do データ移行ツール（Node.js 標準機能のみ）
├── tests/                       # Node.js 標準 node:test 単体・結合テスト
├── docs/                        # 仕様書（spec_v_2_5.md）・フェーズ別計画＆実装報告書・レビュー記録
├── LICENSE                      # MIT License
├── README.md                    # English README
├── README_ja.md                 # 日本語 README
└── package.json                 # テスト実行用スクリプトのみ（依存ゼロ）
```

### テスト実行

要件: Node.js 20+（`npm install` 不要）

```bash
npm test
```

---

## ドキュメント・開発記録

本リポジトリでは仕様書駆動で段階的に開発したドキュメントもそのまま公開しています。

- 詳細仕様書: [docs/spec_v_2_5.md](docs/spec_v_2_5.md)
- フェーズ別実装計画: [docs/plans/](docs/plans/)
- 実装報告書（Walkthrough）: [docs/walkthroughs/](docs/walkthroughs/)
- レビュー・設計変更記録: [docs/review_histories/](docs/review_histories/)
- 将来の検討事項: [FUTURE_PLANS.md](FUTURE_PLANS.md)

---

## ライセンス・同梱ライブラリ

- 本ソフトウェアは [MIT License](LICENSE) の下で公開されています（Copyright (c) 2026 SAkira）。
- 同梱サードパーティライブラリ:
  - [`qr`](https://github.com/paulmillr/qr) (`paulmillr/qr` v0.7.2, MIT License) — ブラウザ内 QR 生成・スキャン用に同梱。詳細は [html/js/vendor/qr/README.md](html/js/vendor/qr/README.md) および [html/js/vendor/qr/LICENSE](html/js/vendor/qr/LICENSE) を参照してください。
