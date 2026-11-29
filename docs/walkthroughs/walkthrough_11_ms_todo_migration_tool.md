# 追加実装報告 11: Microsoft To Do データ移行ツール（`tools/ms-todo-migrate/`）

- 作成日時: 2026-11-29 18:28
- 対応計画書: `docs/plans/plan_11_ms_todo_migration_tool.md`
- 対象仕様書: `docs/spec_v_2_4.md`（3, 4, 5.3, 5.4）

---

## 1. 実装サマリー

Microsoft To Do（個人アカウント）の既存データを Microsoft 公式 Graph Explorer の一時アクセストークンを用いてローカル完結でダンプし、本アプリ仕様（v2.4）の `groups.json`・`tasks/*.md`・`archive/*.md`・`assets/*.jpg` へ変換する移行ユーティリティを `tools/ms-todo-migrate/` に実装しました。

### 作成ファイル一覧

| ファイルパス | 内容 |
|---|---|
| `tools/ms-todo-migrate/converter.js` | Graph API ダンプ JSON → 仕様 v2.4 フォーマット変換の純粋ロジック（`html/js/domain/{groups,markdown,assets}.js` を直接再利用、UTC→JST 期限日補正、繰り返しマッピング＆未対応記録、年別アーカイブ自動振り分け、HTML メモ抽出、JPEG 添付出力＆非 JPEG 退避） |
| `tools/ms-todo-migrate/fetch_ms_todo.mjs` | 環境変数 `MS_GRAPH_TOKEN` を使って全リスト・全タスク・`checklistItems`（サブタスク）・`attachments`（`hasAttachments === true` のみ）を `@odata.nextLink` ページング追従＋`429` リトライ付きで取得し、`tmp/ms_todo_dump.json` へ保存する CLI |
| `tools/ms-todo-migrate/convert_to_app_format.mjs` | 保存済みダンプ JSON を読み込み、`groups.json`・`tasks/`・`archive/`・`assets/`・`attachments_unconverted/`・`migration_report.md` を出力する CLI（`--tz`, `--keep-completed`, `--preserve-default-name` 対応） |
| `tools/ms-todo-migrate/README.md` | Graph Explorer での `Tasks.Read` 同意＆トークン取得手順から変換・Private リポジトリ反映までの手順書 |
| `tests/msTodoMigrate.test.js` | UTC→JST 日付補正、繰り返しルール変換＆非対応検知、HTML メモ抽出、絵文字・サブタスク・添付・年別アーカイブ・`parseGroupsJson()` / `parseTaskDocument()` 警告ゼロ検証テスト（4 件） |

---

## 2. 検証結果

- `npm test`: **75 passed / 0 failed**（既存 71 件＋新規 4 件）
- CLI 動作確認:
  - `node tools/ms-todo-migrate/fetch_ms_todo.mjs --help` 正常終了
  - `node tools/ms-todo-migrate/convert_to_app_format.mjs --help` 正常終了
- 外部依存ゼロ、`html/` 配下への影響ゼロ、既定入出力は `.gitignore` 対象の `tmp/` 配下に隔離済み。

---

## 3. ご利用方法（クイックガイド）

詳細は `tools/ms-todo-migrate/README.md` を参照してください。

```powershell
# 1. Graph Explorer で Tasks.Read に同意後、Access token をセット
$env:MS_GRAPH_TOKEN = "eyJ0eXAi..."

# 2. 生データを tmp/ へ一括取得
node tools/ms-todo-migrate/fetch_ms_todo.mjs --out tmp/ms_todo_dump.json

# 3. 本アプリ仕様 v2.4 形式へ変換
node tools/ms-todo-migrate/convert_to_app_format.mjs --in tmp/ms_todo_dump.json --out tmp/ms_todo_converted
```

生成された `tmp/ms_todo_converted/migration_report.md` を確認のうえ、`groups.json`・`tasks/`・`archive/`・`assets/` をデータ保存用 Private リポジトリへコピー＆ Push すれば移行完了です。
