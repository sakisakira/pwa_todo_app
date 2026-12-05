# Microsoft To Do データ移行ツール

Microsoft To Do（個人 Microsoft アカウント）のタスク・サブタスク（ステップ）・期限・繰り返し・添付画像を、Microsoft 公式の **Graph Explorer** とローカル Node.js スクリプトだけで安全にエクスポートし、本アプリ（仕様 v2.4）形式へ変換するユーティリティです。

## 特徴
- 外部サードパーティサービスへ Microsoft アカウント権限を一切渡しません。
- 取得（Fetch）と変換（Convert）を分離しているため、一度ダンプすればオフラインで何度でも変換オプションを試せます。
- 既定の入出力先は `.gitignore` 対象の `tmp/` 配下です。

---

## 手順

### 1. Graph Explorer で一時アクセストークンを取得する
1. ブラウザで [Microsoft Graph Explorer](https://developer.microsoft.com/graph/graph-explorer) を開き、右上のアイコンから Microsoft To Do を利用している Microsoft アカウントでサインインします。
2. **重要**: 上部のクエリ URL 入力欄を **`https://graph.microsoft.com/v1.0/me/todo/lists`** に書き換えます。
   - ※ Modify permissions タブは「URL 欄に入力されているエンドポイントに必要な権限」だけを表示する仕組みのため、初期値の `.../v1.0/me` のままだと `User.Read` しか表示されません。
3. クエリ欄の下にある **Modify permissions** タブを開き、表示された **`Tasks.Read`** の横の **Consent（同意）** ボタンを押して許可します。
4. 念のため **Run query** を 1 回押して自分の To Do リスト一覧が `200 OK` で返ってくることを確認したあと、隣の **Access token** タブからトークン（約 1 時間有効・読み取り専用）をコピーします。

### 2. Microsoft To Do データをローカルへダンプする（Fetch）

PowerShell の場合（トークンは環境変数でのみ渡し、ファイルには保存されません）：

```powershell
$env:MS_GRAPH_TOKEN = "eyJ0eXAi..."
node tools/ms-todo-migrate/fetch_ms_todo.mjs --out tmp/ms_todo_dump.json
```

#### 添付ファイル付きタスクで `401 Unauthorized` が出る場合（個人アカウントの注意点）
個人用 Microsoft アカウントでは、`lists`・`tasks`・`checklistItems`（サブタスク）は取得できても、**添付ファイル（`/attachments`）エンドポイントだけ Microsoft Graph 側の制限で `401 Unauthorized` が返る**ことがあります。

リスト取得の途中（例: `[1/21] Fetching tasks for "タスク"...` の直後など）で `401` が発生する場合は、**`--skip-attachments`** を付けて実行してください：

```powershell
node tools/ms-todo-migrate/fetch_ms_todo.mjs --out tmp/ms_todo_dump.json --skip-attachments
```

### 3. 本アプリ形式（v2.4）へ変換する（Convert）

```powershell
# デフォルト：未完了は tasks/*.md、完了済みは年別の archive/*.md へ自動振り分け
node tools/ms-todo-migrate/convert_to_app_format.mjs --in tmp/ms_todo_dump.json --out tmp/ms_todo_converted

# 完了済みタスクも tasks/*.md に残したい場合
node tools/ms-todo-migrate/convert_to_app_format.mjs --in tmp/ms_todo_dump.json --out tmp/ms_todo_converted --keep-completed
```

#### オプション一覧
- `--in <path>`: 入力ダンプ JSON（既定: `tmp/ms_todo_dump.json`）
- `--out <dir>`: 出力先ディレクトリ（既定: `tmp/ms_todo_converted`）
- `--tz <IANA>`: UTC 期限日を現地日付へ変換するタイムゾーン（既定: `Asia/Tokyo`）
- `--keep-completed`: 完了済みタスクを `archive/` へ分けず `tasks/*.md` に残す
- `--preserve-default-name`: 既定リストの表示名（「タスク」等）をそのまま使う（未指定時は `インボックス`）

### 4. 確認して Private データリポジトリへ反映する
1. `tmp/ms_todo_converted/migration_report.md` を開き、移行件数・未対応の繰り返し設定・非 JPEG 添付ファイルの有無を確認します（タスクメモは仕様 v2.5 の `  > ` 形式で Markdown へ直接反映済みです）。
2. `tmp/ms_todo_converted/` のうち **`groups.json`**, **`tasks/`**, **`archive/`**, **`assets/`** を、ご自身のデータ保存用 Private リポジトリへコピーしてコミット＆ Push します（`migration_report.md` と `attachments_unconverted/` は確認用のためコピー不要です）。
3. ToDo アプリ右上の `↻`（手動同期）を押すと、移行したグループとタスクが一括で取り込まれます。

---

## 既知の仕様・注意点

- **過去の完了済みタスクも含まれる点**:
  - `fetch_ms_todo.mjs` は Microsoft To Do 上に残っている過去の完了済みタスクもすべて取得します。既定の変換では年別の `archive/{id}_{year}.md` へ振り分けられますが、過去の完了履歴を移行したくない場合は、Private リポジトリへコピーする際に `archive/` をコピーしない（または不要ファイルを削除する）運用にしてください。
  - また、未完了タスク配下の完了済みサブタスク（チェックリスト項目）はそのまま `tasks/*.md` に残ります。
- **タスク・サブタスクの並び順について**:
  - Microsoft Graph API は Microsoft To Do アプリ画面上の手動ドラッグ並び順をそのまま返す仕様になっていないため、移行後のリスト・タスク・サブタスクの順序が MS To Do 上の見た目と異なる場合があります。移行後、必要に応じてアプリ上で `≡` ドラッグ等により並び替えてください。
