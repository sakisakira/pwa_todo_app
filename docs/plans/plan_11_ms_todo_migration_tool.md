# 追加計画 11: Microsoft To Do データ移行ツール（`tools/ms-todo-migrate/`）

- 作成日時: 2026-11-29 17:40
- 対象仕様書: `docs/spec_v_2_4.md`（3, 4, 5.3, 5.4）
- 想定実装報告先: `docs/walkthroughs/walkthrough_11_ms_todo_migration_tool.md`

---

## 1. 背景・これまでの検討経緯

1. **移行の課題**:
   - 本アプリ（v1.0.0）の実機動作・オフライン動作を確認できたため、現在利用中の Microsoft To Do から既存タスクを移行したい。
   - Microsoft To Do アプリ本体には JSON / CSV エクスポート機能が存在しない。
2. **取得方式の選定**:
   - **Microsoft 公式の Graph Explorer**（`https://developer.microsoft.com/graph/graph-explorer`）を用いれば、個人 Microsoft アカウントでも Azure アプリ登録なしで `Tasks.Read`（読み取り専用）権限の一時トークンを取得でき、第三者サービスへ認証情報を渡さずに手元で安全にデータを取得できる。
   - Graph API の単発クエリ（`/me/todo/lists?$expand=tasks`）はページング（`@odata.nextLink`）による欠損や、**ステップ（サブタスク＝`checklistItems`）・添付ファイル（`attachments`）が `$expand` 非対応で取得できない**制約があるため、ローカル Node.js スクリプトから子エンドポイントを含めて一括取得する方式を採用する。
   - 絵文字（🥚・🍦 など）は UTF-8 テキストとしてそのまま取得・保持可能。
3. **配置ディレクトリの決定**:
   - 配信用ディレクトリ `html/` とは明確に分離し、今後の運用・移行補助ツール置き場も兼ねてリポジトリ直下に **`tools/ms-todo-migrate/`** を新設する。

---

## 2. 設計方針

1. **「取得（Fetch）」と「変換（Convert）」の 2 段階分離**
   - **Step 1（取得）**: Graph API から生データを JSON ファイルへダンプ保存する（トークン有効期限 1 時間以内に 1 回だけ実行）。
   - **Step 2（変換）**: 保存した JSON ダンプから本アプリ仕様 v2.4 形式（`groups.json`, `tasks/*.md`, `archive/*.md`, 必要に応じて `assets/`）へ完全オフラインで何度でも変換・再調整できるようにする。
2. **既存ドメインシリアライザの直接再利用**
   - `html/js/domain/groups.js` および `html/js/domain/markdown.js` を直接インポートして書き出すことで、本アプリとのフォーマット整合性（4 桁 ID、2 スペース整形 JSON、厳格 Markdown サブセット）を 100% 保証する。
3. **個人データと認証情報の漏洩防止**
   - 一時トークンはコマンドライン引数（シェル履歴に残る）ではなく環境変数 `MS_GRAPH_TOKEN` で受け取り、ログや出力ファイルへ一切書き出さない。
   - デフォルトのダンプ先・変換結果出力先を `.gitignore` 対象の `tmp/` 配下とし、個人 ToDo データが誤ってアプリリポジトリへコミットされる事故を防ぐ。
4. **依存ゼロ維持**
   - Node.js 20+ 標準の `fetch` と標準モジュール（`node:fs/promises`, `node:path`）のみで実装し、`package.json` の依存ゼロを維持する。

---

## 3. 作成ファイル一覧

### 新規作成（5 ファイル）

| ファイルパス | 役割 |
|---|---|
| `tools/ms-todo-migrate/fetch_ms_todo.mjs` | Microsoft Graph API からリスト・全タスク・`checklistItems`（サブタスク）・`attachments`（`hasAttachments === true` のみ）をページング追従で直列取得し、生 JSON ダンプを保存する CLI |
| `tools/ms-todo-migrate/converter.js` | MS To Do ダンプ JSON → 本アプリ仕様 v2.4 形式（`groups.json`, `tasks/*.md`, `archive/*.md`, 移行レポート）へ変換する純粋ロジック（単体テスト対象） |
| `tools/ms-todo-migrate/convert_to_app_format.mjs` | ダンプ JSON を読み込み `converter.js` で変換してファイル一式を出力する CLI（完了タスク振り分け・タイムゾーン等のオプション対応） |
| `tools/ms-todo-migrate/README.md` | Graph Explorer でのトークン取得手順、Fetch / Convert コマンド実行例、生成ファイルを Private データリポジトリへ反映する手順書 |
| `tests/msTodoMigrate.test.js` | `converter.js` の単体テスト（リスト採番・インボックス優先、UTC→JST 期限日変換、繰り返しルール変換＆非対応警告、サブタスク・絵文字保持、完了タスクの年別 `archive/` 振り分け、メモ退避レポート） |

---

## 4. 変換マッピング仕様詳細（`converter.js`）

1. **リスト → グループ（`groups.json` / `tasks/*.md`）**:
   - `wellknownListName === "defaultList"`（MS To Do の既定「タスク」リスト）を先頭の **`0001_inbox`**（`tasks/0001_inbox.md`）へ割り当てる（`groups.json` の表示名は「インボックス」または元名を選択可）。
   - その他のリストは `0002`, `0003`, ... と 4 桁採番（リスト名に ASCII 英数字があればサニタイズしてスラッグ付与、日本語のみなら番号のみ `0002.md`）。
2. **タスク＆サブタスク（`checklistItems`）**:
   - `title` および各サブタスクの `displayName` は UTF-8（絵文字含む）をそのまま保持し、改行・前後空白のみ安全に正規化。
   - `status === "completed"` → `- [x]`、それ以外 → `- [ ]`。サブタスクも `isChecked` に応じて `  - [x]` / `  - [ ]`。
3. **期限日（`dueDateTime`）のタイムゾーン補正**:
   - Microsoft To Do の Graph API は、日本時間 `2026-11-29` の期限を `{ dateTime: "2026-11-28T15:00:00.0000000", timeZone: "UTC" }` として返す仕様がある。
   - 先頭 10 文字を機械的に切り出すと期限が 1 日ズレるため、`Intl.DateTimeFormat` を用いて対象タイムゾーン（デフォルト `Asia/Tokyo`、`--tz` で変更可）へ変換してから `YYYY-MM-DD` を算出する。
4. **繰り返しルール（`recurrence`）**:
   - `daily`（interval=1）→ `repeat:daily`
   - `weekly`（interval=1）→ `repeat:weekly`
   - `absoluteMonthly` / `relativeMonthly`（interval=1）→ `repeat:monthly`
   - `absoluteYearly` / `relativeYearly`（interval=1）→ `repeat:yearly`
   - 上記以外の複雑な繰り返し（隔週・N 日ごと・特定曜日組み合わせ等）は、無理に誤変換せず `migration_report.md` に元設定を一覧出力して手動確認を促す。
5. **完了済みタスクの扱い**:
   - **デフォルト**: 未完了タスクを `tasks/{id}.md` へ、完了済みタスクを `completedDateTime` の西暦年ごとに **`archive/{id}_{year}.md`** へ自動振り分け（MS To Do 上の過去完了タスクでアクティブ一覧が埋まるのを防ぐ）。
   - **`--keep-completed` オプション**: 完了済みタスクも `tasks/{id}.md` に `- [x]` のまま残す。
6. **タスクメモ（`body.content`）および添付ファイルの保全**:
   - 本アプリ仕様（v2.4）にはタスク本文メモ構文がないため、非空の `body.content` を持つタスクは **`migration_report.md`** にグループ名・タスク名・メモ全文を漏らさず出力し、データ消失を防ぐ。
   - `hasAttachments === true` のタスクから取得した画像添付（`contentBytes` が含まれるもの）は `assets/` へ保存候補として出力しつつ、詳細（非画像添付の有無・サイズ等）を `migration_report.md` に記録する。

---

## 5. 想定利用フロー（ユーザー手元）

```powershell
# 1. Graph Explorer で Tasks.Read 同意後、Access token を環境変数へセット（一時セッションのみ）
$env:MS_GRAPH_TOKEN = "eyJ0eXAi..."

# 2. 生データを tmp/ へ一括ダンプ（ページング・サブタスク・添付含む）
node tools/ms-todo-migrate/fetch_ms_todo.mjs --out tmp/ms_todo_dump.json

# 3. 本アプリ仕様 v2.4 形式へ変換（オフラインで何度でもやり直し可能）
node tools/ms-todo-migrate/convert_to_app_format.mjs --in tmp/ms_todo_dump.json --out tmp/ms_todo_converted

# 4. tmp/ms_todo_converted/ 内の groups.json, tasks/, archive/, migration_report.md を目視確認し、
#    問題なければ Private データリポジトリへコピー＆ git push
```

---

## 6. 検証方法・完了条件

1. `tests/msTodoMigrate.test.js` を追加し、既存 71 テストと合わせて `npm test` が全件パスすること。
2. 変換出力された `groups.json` と `tasks/*.md` が、本アプリの `parseGroupsJson()` および `parseTaskDocument()` を **警告 0 件・エラー 0 件** でそのままパースできることをテストで検証すること。
3. 外部依存ゼロ・`html/` への影響ゼロ・`README.md` 完備で、実装結果を `docs/walkthroughs/walkthrough_11_ms_todo_migration_tool.md` に記録すること。
