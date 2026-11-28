# Phase 2 実装計画: コアロジック層（Domain）＆単体テスト

- 作成日時: 2026-11-28 11:30
- 最終更新日時: 2026-11-28 11:42（グループID通し番号を4桁ゼロ埋めスタートへ変更。経緯: `docs/review_histories/review_02_group_id_4digits.md`）
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 2）
- 対象仕様書: `docs/spec_v_2_3.md`（3, 4, 5.3, 5.4, 7.1, 7.2, 7.3）
- 想定実装報告先: `docs/walkthroughs/walkthrough_02_core_domain.md`

---

## 1. 目的

アプリのデータ整合性の核となる以下 4 領域の純粋ロジックを、DOM・IndexedDB・ネットワークに一切依存しないモジュールとして `html/js/domain/` に実装し、`node --test` による網羅的な単体テストで品質を保証する。

1. `groups.json` のパース・軽量スキーマ検証・整形出力・グループ ID 採番
2. タスク Markdown の厳格サブセットのパース・シリアライズ（ラウンドトリップ保証）
3. 繰り返しタスクの日付計算（月末丸め）・完了時分裂・未来タスク／期限切れ判定
4. Markdown および `groups.json` のコンフリクトマージ（新規 ID 自動再採番含む）

---

## 2. 設計方針

1. **完全な純粋モジュール（副作用ゼロ）**
   - `html/js/domain/` 配下では `window`, `document`, `indexedDB`, `fetch`, 暗黙の現在時刻（`new Date()`）に依存しない。日付やタイムスタンプは呼び出し元から文字列引数（例: `"2026-11-28"`）で渡すことで、テストを 100% 決定論的にする。
2. **タイムゾーン安全な日付計算**
   - `YYYY-MM-DD` の日付加算・月末丸めは、`Date` のローカル／UTC 解釈ズレを避けるため整数 `{ year, month, day }` ベースで計算する。
3. **後続フェーズとの明確なインターフェース**
   - Phase 4/7 のアーカイブ追記・画像キャッシュ GC・同期時の再採番でそのまま再利用できるよう、小さなユーティリティ（`serializeTask`, `extractReferencedAssets`, `renumbered` 結果マップ等）を最初から整理して公開する。
4. **規約遵守**
   - 外部依存ゼロ、コード内コメントは英語で記述する。

---

## 3. 作成ファイル一覧

| ファイルパス | 役割 |
|---|---|
| `html/js/domain/groups.js` | `groups.json` パース・スキーマ検証・2スペース整形出力・ID/スラッグ採番・初期データ生成 |
| `html/js/domain/markdown.js` | Markdown パース・シリアライズ・タスク単体出力・画像参照抽出・コンフリクト見出し扱い |
| `html/js/domain/recurrence.js` | 日付妥当性検証・月末丸め計算・次回期限算出・繰り返し完了分裂・未来／期限切れ判定 |
| `html/js/domain/merge.js` | Markdown 両方残すマージ・コンフリクト解決・`groups.json` マージ＆新規 ID 自動再採番 |
| `tests/groups.test.js` | `groups.js` の単体テスト（正常系・構文エラー・スキーマ不正・採番・スラッグ正規化） |
| `tests/markdown.test.js` | `markdown.js` の単体テスト（ラウンドトリップ・本文内バッククォート非誤爆・競合ブロック・画像抽出） |
| `tests/recurrence.test.js` | `recurrence.js` の単体テスト（月末丸め・うるう年・`after-Nd`・分裂リセット・未来折りたたみ判定） |
| `tests/merge.test.js` | `merge.js` の単体テスト（重複除外付きマージ・解決統合・ID 衝突自動再採番・`nextId` 更新） |

---

## 4. モジュール別詳細仕様

### 4.1 `html/js/domain/groups.js`
- `sanitizeSlug(rawSlug)`: 半角英数字・`_`・`-` 以外を除去し小文字化（空文字ならスラッグなし扱い）。
- `formatGroupId(num, slug = "")`: `0001_inbox` または `0003` 形式を生成（4 桁ゼロ埋め、10000 以上も桁あふれせず維持）。
- `buildTaskFilePath(groupId)` / `buildArchiveFilePath(groupId, year)`: `tasks/{id}.md` / `archive/{id}_{year}.md` を生成。
- `allocateGroupEntry(nextId, name, slug = "")`: 新規グループ `{ id, name, file }` と更新後 `nextId + 1` を返す。
- `createInitialGroupsData()`: 初回セットアップ用の `{ nextId: 2, groups: [{ id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" }] }` を返す。
- `validateGroupsData(data)` / `parseGroupsJson(rawText)`:
  - `JSON.parse` 例外をキャッチし、構文エラー時は `{ ok: false, kind: "syntax", message }` を返す。
  - スキーマ検証（仕様書 7.3 節）: `nextId` が正の整数、`groups` が配列、各要素の `id` / `name` / `file` が空でない文字列、`id` 重複なし。違反時は `{ ok: false, kind: "schema", message }` を返す。
- `serializeGroupsJson(data)`: `JSON.stringify(data, null, 2) + "\n"` で整形出力する（仕様書 3 節）。

### 4.2 `html/js/domain/markdown.js`
- **データ構造**:
  ```js
  {
    title: "買い物リスト",
    sections: [
      {
        type: "main", // or "conflict"
        heading: null, // conflict 時は "## " を除いた見出し文字列
        tasks: [
          {
            title: "冷蔵庫の掃除",
            completed: false,
            due: "2026-11-25", // or null
            repeat: null,      // "daily" | "weekly" | "monthly" | "yearly" | "after-Nd" | null
            subtasks: [{ title: "棚を拭く", completed: false }],
            images: [{ alt: "メモ画像1", path: "../assets/20261126_a1b2c3.jpg" }]
          }
        ]
      }
    ]
  }
  ```
- **パース仕様**:
  - 改行コードを `\n` に正規化。
  - `# ` をグループタイトル、`## ` をコンフリクトセクション区切りとして保持。
  - タスク行末から順にバッククォート付きトークン（`` `due:YYYY-MM-DD` ``、`` `repeat:daily|weekly|monthly|yearly|after-Nd` ``）を抽出。本文中のバッククォートには反応しない。
  - 2 スペースインデント配下の `- [ ]` / `- [x]` をサブタスク、`- ![alt](path)` を添付画像として直前タスクへ紐づける。
- **シリアライズ仕様**:
  - `serializeTask(task)`: タスク 1 件（メタデータは必ず `` `due:...` `` → `` `repeat:...` `` の順、配下にサブタスク → 画像の順）を文字列化。
  - `serializeTaskDocument(doc)`: `# {title}\n\n` に続けて各セクションとタスクを出力（末尾改行付き）。
  - `extractReferencedAssets(markdownText)`: `../assets/{filename}` 形式の参照ファイル名一覧（`Set`）を抽出。

### 4.3 `html/js/domain/recurrence.js`
- **日付ユーティリティ**:
  - `isValidDateString(dateStr)` / `compareDateStrings(a, b)`
  - `addDays(dateStr, days)`
  - `addMonthsClamped(dateStr, months)`（1/31 + 1ヶ月 → 2/28 or 2/29 の月末丸め）
  - `addYearsClamped(dateStr, years)`（うるう年 2/29 + 1年 → 2/28 の月末丸め）
- **繰り返し計算**:
  - `isValidRepeatRule(rule)`: `daily`, `weekly`, `monthly`, `yearly`, `after-[1-9]\d*d` を検証。
  - `calculateNextDueDate(currentDue, repeatRule, completedDate)`:
    - `daily` / `weekly` / `monthly` / `yearly`: `currentDue || completedDate` を基準に次回日付を算出。
    - `after-Nd`: 常に `completedDate` から N 日後を算出。
- **完了時分裂処理**:
  - `splitRecurringTaskOnComplete(task, completedDate)`:
    - 今回分: `completed: true`, `repeat: null`（`due`, `subtasks`, `images` を保持）。
    - 次回分: `completed: false`, `due: nextDue`, `repeat: task.repeat`, `subtasks` は全件 `completed: false` にリセットして複製、`images` も複製して引き継ぐ。
- **表示判定**:
  - `isFutureTask(task, todayDate, lookaheadDays = 0)`: 未完了かつ `due > addDays(todayDate, lookaheadDays)` なら `true`。
  - `isOverdueTask(task, todayDate)`: 未完了かつ `due < todayDate` なら `true`。

### 4.4 `html/js/domain/merge.js`
- **Markdown コンフリクトマージ**:
  - `mergeConflictedMarkdown(remoteMd, localMd, timestampLabel)`:
    - リモート側をベースとし、ローカル側のタスク群からリモート側と内容完全一致（正規化シリアライズ一致）のタスクを除外。
    - 差分タスクが残る場合のみ、末尾に `## ⚠️ 競合した変更 (${timestampLabel})` セクションを追加して返す（`{ markdown, hasConflict, addedCount }`）。
  - `resolveConflictSection(doc, sectionIndex)`:
    - 指定した `conflict` セクションのタスクを直前の通常セクションへ統合し、`## ` 見出しを削除する。
- **`groups.json` コンフリクトマージ**:
  - `mergeGroupsManifest(remoteData, localData, options = {})`:
    - `options`: `{ newGroupIds = [], renamedGroupIds = [] }`
    - リモート配列をベースに、`renamedGroupIds` に該当する既存グループの名前変更を反映。
    - `newGroupIds` に該当するローカル新規グループを末尾へ統合。
    - リモート側に既存の通し番号（先頭の数字部分）または `id` / `file` と衝突している新規グループは、`max(remote.nextId, local.nextId)` から自動再採番し、`nextId` を進める。元のスラッグがあれば維持する（例: `0004_work` → `0005_work`）。
    - `{ data, renumbered }` を返す（`renumbered` は `{ oldId, newId, oldFile, newFile }` の配列）。

---

## 5. 検証方法

1. `npm test`（`node --test`）を実行し、既存 `smoke.test.js` に加えて新規 4 テストファイルの全ケースがパスすることを確認する。
2. 主なエッジケースを必ずテストに含める:
   - 本文中に `` `npm run build` `` や `` `due:2026-01-01` `` が含まれても行末以外はメタデータとして誤爆しないこと
   - 1月31日 + `monthly` → 2月28日 / うるう年2月29日、2024-02-29 + `yearly` → 2025-02-28
   - `after-30d` が元期限ではなく完了日基準で算出されること
   - 繰り返しタスク完了分裂でサブタスクがすべて未完了リセットされ、元オブジェクトが破壊されない（イミュータブル）こと
   - `groups.json` の末尾カンマ・不正 `nextId`・重複 `id` を正しくエラー検知すること
   - オフライン同時新規グループ作成で `0004_work` がリモート `0004_other` と衝突したとき `0005_work` へ自動再採番されること

---

## 6. 完了条件

- `html/js/domain/` の 4 モジュールおよび `tests/` の 4 テストファイルが作成されていること。
- `npm test` が全件パスし、外部依存がゼロであること。
- 実装結果を `docs/walkthroughs/walkthrough_02_core_domain.md` に記録すること。
