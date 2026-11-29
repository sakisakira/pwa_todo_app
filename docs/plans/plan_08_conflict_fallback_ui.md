# Phase 8 実装計画: コンフリクト解決 UI・異常系フォールバック

- 作成日時: 2026-11-29 14:52
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 8）
- 対象仕様書: `docs/spec_v_2_4.md`（4, 6.4, 7.1, 7.2, 7.3）
- 想定実装報告先: `docs/walkthroughs/walkthrough_08_conflict_fallback_ui.md`

---

## 1. 目的

複数端末の同時オフライン編集や GitHub 上での手編集ミスが発生しても、**データを一切消失させず、アプリ上から迷わず復旧できる体験**を完成させる。

Phase 2 / Phase 7 で構築済みの非破壊マージ・同期停止エンジンを基盤に、以下 3 系統の UI とエッジケース補強を仕上げる。

1. **Markdown 競合解決 UI（仕様 4 節・7.1 節）**: サイドバーのグループ赤警告バッジ、競合ブロック警告枠、「解決済み」ボタンによる `## ` 見出し除去＆通常タスク統合。
2. **`groups.json` 競合マージ＋新規グループ ID 自動再採番の統合検証と補強（仕様 7.2 節）**: 同時オフライン作成時の再採番で選択中グループやアーカイブキューが破綻しないことの確認・通知。
3. **`groups.json` 破損時の安全フォールバック＆復旧導線（仕様 7.3 節）**: 警告バナーのアクションボタン、詳細モーダル（エラー概要・`JSON.parse` / スキーマ詳細・GitHub 編集リンク・「修正したので再同期する」ボタン）、キャッシュなしの初回起動時エラー案内パネル。

---

## 2. 設計方針

1. **責務の分離と純粋ロジックのテスト容易性**
   - `groups.json` 復旧モーダルおよび初回エラー案内パネルの制御は専用モジュール `html/js/ui/fallbackModal.js` に切り出し、`main.js` の肥大化を避ける。
   - GitHub 編集 URL 生成（`buildGitHubGroupsEditUrl`）と「キャッシュが存在しない初回起動状態」判定（`isCachelessInitialState`）は DOM 非依存の純粋関数としてエクスポートし、Node.js 上の `node:test` で直接検証する。
2. **既存キャッシュ保護と操作継続の保証（仕様 7.3 節）**
   - IndexedDB に同期済みキャッシュまたはユーザー作成のローカルデータが存在する場合は、`groups.json` 破損中でも通常どおり閲覧・ローカル編集を継続できる（警告バナー＋`🔴 要対応` バッジ経由で詳細モーダルを開く）。
   - キャッシュが存在しない初回起動時（`lastSyncedAt === null`、`manifestMeta.sha === null`、全グループ未同期かつタスク 0 件・変更 0 件）のみ、メイン領域へエラー案内パネルを表示して GitHub での修復・再同期へ誘導する。
3. **`groups.json` エラー残存時の `304` 誤解除防止**
   - `syncEngine.js` の `304 Not Modified` 早期リターン条件に `!lastError` を含め、`groups_json_invalid` や `uninitialized` エラーが残存している状態で `304` 応答により誤ってエラー解除されることを防ぐ。
4. **セキュリティ・品質原則の継続**
   - 外部ライブラリ・外部 CDN ゼロ、`innerHTML` 不使用（`createElement` / `textContent` のみ）、外部リンクには `target="_blank" rel="noopener noreferrer"` を必ず付与する。

---

## 3. 作成・更新ファイル一覧

### 新規作成（2 ファイル）

| ファイルパス | 役割 |
|---|---|
| `html/js/ui/fallbackModal.js` | `groups.json` 破損時の詳細・修復 `<dialog>` モーダル、初回キャッシュなしエラー案内パネル制御、純粋ヘルパー（`buildGitHubGroupsEditUrl`, `isCachelessInitialState`） |
| `tests/conflictFallback.test.js` | Phase 8 結合・単体テスト（競合解決→再同期、新規グループ ID 衝突の自動再採番＋選択・アーカイブ追従、`groups.json` 破損→キャッシュ継続編集→修復後再同期復旧、GitHub 編集 URL 生成、初回キャッシュなし判定） |

### 更新（7 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/js/storage/todoStore.js` | `resolveConflictSection(groupId, sectionIndex)` を追加（`domain/merge.js` 利用）。`getState()` に各グループの `hasConflict` と `conflictGroupIds` を追加 |
| `html/js/sync/syncEngine.js` | `groups_json_invalid` の `lastError` に構造化情報（`parseKind`, `detail`）を付与。`lastError` 残存時の `304` 早期終了を防止。新規グループ再採番時に `uiState.selectedGroupId` を新 ID へ追従し、戻り値に `renumbered` 配列を返却 |
| `html/js/ui/groupSidebar.js` | 競合セクションを含むグループ行に赤い「⚠️ 競合」バッジと `.has-conflict` クラスを表示。アクティブグループヘッダーにも競合中バッジを表示 |
| `html/js/ui/taskList.js` | 競合セクションを `.conflict-block` 警告枠で囲み、見出し・操作案内・**「解決済み」ボタン**を配置。競合タスク全削除後の 0 件状態でも「解決済み」で枠を閉じられる案内を表示 |
| `html/index.html` | `#current-group-conflict-badge`（グループヘッダー用）、`#initial-error-panel`（初回キャッシュなし案内用）、`#groups-error-dialog`（`groups.json` 詳細・修復モーダル）を追加 |
| `html/css/app.css` | グループ赤警告バッジ、競合ブロック警告枠＆「解決済み」ボタン、バナー内アクションボタン、初回エラー案内パネル、詳細モーダルのスタイルを追加 |
| `html/js/main.js` | `createBannerManager` をアクションボタン付きに拡張、`fallbackModal` を結線、`🔴 要対応` バッジタップ時の遷移（`groups.json` 詳細モーダル / 設定モーダル / 最初の競合グループへジャンプ）、自動再採番トースト通知、`APP_VERSION = "0.8.0"` 更新 |

---

## 4. 詳細仕様

### 4.1 Markdown 競合解決フロー（`todoStore.js` / `groupSidebar.js` / `taskList.js`）
- **ストア操作**:
  - `store.resolveConflictSection(groupId, sectionIndex)` が `domain/merge.js` の `resolveConflictSection(doc, sectionIndex)` を呼び出し、該当の `## ` セクション見出しを削除して配下の残タスクを `main` セクション末尾へ統合する。
  - `dirty = true` で IndexedDB へ保存し、`emit({ localMutation: true })` により 2.5 秒デバウンス自動 Push が走る。
  - 戻り値 `{ resolved: boolean, mergedTaskCount: number }` を返し、UI 側でトースト通知を出す。
- **サイドバー＆ヘッダー通知**:
  - `group.hasConflict === true` のグループ行に赤バッジ `⚠️ 競合` を表示。
  - 画面上部バナー（`conflict-notice`）に「競合グループを開く」ボタンを配置し、ヘッダーの `🔴 要対応` バッジ押下時（エラーなし＆競合あり時）も最初の競合グループを選択してタスク画面へ遷移する（モバイル 2 画面構成でも `mobileNav.showTasksView()` で直接表示）。
- **競合ブロック UI**:
  - 警告枠（`.conflict-block`）内に見出し（`## ` のテキスト）・操作説明・「解決済み」ボタン・タスクカード一覧をまとめて表示する。
  - ユーザーは重複タスクを削除・編集・チェックしたうえで「解決済み」を押すことで競合状態を解除できる。

### 4.2 `groups.json` 競合マージと ID 再採番の補強（`syncEngine.js`）
- リモート側で先に採番された番号（例：`0004`）とローカル新規グループ（例：`0004_work`）が衝突した場合、既存の `mergeGroupsManifest()` で `0005_work` へ自動再採番した際：
  - `storage` のグループ本体と `archiveQueue` に加え、`uiState.selectedGroupId` が `oldId` と一致していれば `newId` へ更新し、再読込時に表示グループが勝手に切り替わらないようにする。
  - `executeSyncCycle()` の戻り値に `renumbered` 配列を含め、1 件以上あれば `main.js` でトースト通知（例：「新規グループの ID 衝突を自動再採番しました（0004_work → 0005_work）」）を表示する。

### 4.3 `groups.json` 破損時の詳細モーダル＆初回案内（`fallbackModal.js` / `index.html` / `main.js`）
- **GitHub 編集リンク生成（`buildGitHubGroupsEditUrl`）**:
  - `https://github.com/{owner}/{repo}/edit/{branch}/groups.json` を生成（`owner`・`repo`・`branch` の各パスセグメントを `encodeURIComponent` で安全にエンコード）。
- **詳細モーダル（`#groups-error-dialog`）の表示項目**:
  1. エラー概要（`groups.json の形式が正しくありません` ＋ `構文エラー (syntax)` / `構造エラー (schema)` ラベル）
  2. `JSON.parse` / スキーマ検証のエラー詳細メッセージ（等幅フォント枠で表示）
  3. データ保護の説明（キャッシュあり時：「IndexedDB に保存済みのデータで閲覧・編集を継続できます」）
  4. GitHub 編集ページへのリンクボタン（`GitHub で groups.json を編集 ↗`、`target="_blank" rel="noopener noreferrer"`）
  5. **「修正したので再同期する」ボタン**：押下時に `syncEngine.syncNow("manual")` を実行。正常パースできてエラー解除されたら自動でモーダルを閉じ、ローカルに溜まっていた未同期変更も同期完了した旨をトースト通知する。引き続きエラーの場合はモーダル内のエラー詳細を最新内容へ更新する。
- **キャッシュなし初回起動時の案内パネル（`#initial-error-panel`）**:
  - `isCachelessInitialState(storeState, syncStatus)` が `true` かつ `lastError?.kind === "groups_json_invalid"` のときのみ表示し、エラー詳細・GitHub 編集リンク・「修正したので再同期する」ボタン・「設定を開く」ボタンをメイン領域へ提示する。

---

## 5. 検証方法

1. **自動テスト（`npm test`）**:
   - 新設 `tests/conflictFallback.test.js` にて以下を網羅検証し、既存 57 テストと合わせて全件パスを確認する：
     - Markdown 競合発生 → `todoStore.resolveConflictSection()` で解決 → `hasConflict === false` & `dirty === true` → 同期 Push でリモートから `## ` 見出しが消え、ステータスが `synced` へ復帰すること
     - 2 端末オフライン同時グループ作成（同一番号 `0002` 衝突） → `syncEngine` で自動再採番（`0003`）され、タスクファイル Push・`groups.json` Push・`archiveQueue` 追従・`selectedGroupId` 維持が行われること
     - `groups.json` 構文エラー／スキーマ不正時 → ローカルキャッシュ無傷・通常ローカル編集継続可能 → GitHub 側修正後に再同期するとエラー自動解除＆溜まっていたローカル変更が安全に Push されること（途中で `304` になっても誤解除されないことも確認）
     - `buildGitHubGroupsEditUrl()` の通常ブランチ・スラッシュ入りブランチ・未設定時テスト
     - `isCachelessInitialState()` の初回空状態 vs 同期済みキャッシュあり vs ローカル編集ありの境界判定テスト
2. **実リポジトリ動作確認（ユーザー手元ブラウザ）**:
   - **パターン A（Markdown 競合）**: GitHub Web 画面で `tasks/0001_inbox.md` を直接編集しつつ、アプリ側をオフライン（DevTools Offline）にして同じグループに別タスクを追加 → オンライン復帰して同期 → 赤バッジ・警告枠表示を確認 → 重複整理後「解決済み」ボタン押下で通常リスト統合＆同期完了すること。
   - **パターン B（ID 衝突）**: GitHub Web 画面で `groups.json` に次番号グループを先に追加しつつ、アプリ側オフラインで新規グループ作成 → オンライン復帰同期で自動再採番され、両方のグループがデータ消失せず残ること。
   - **パターン C（`groups.json` 破損）**: GitHub Web 画面で `groups.json` に末尾カンマ等を入れて壊す → 手動リロード → 警告バナー・`🔴 要対応`・詳細モーダル表示・ローカル編集継続を確認 → モーダル内の GitHub 編集リンクから修復 → 「修正したので再同期する」ボタンで自動復旧＆未同期変更の反映を確認。

---

## 6. 完了条件

- 新規 2 ファイル・更新 7 ファイルが計画通りに実装され、`npm test` が全件パスすること。
- 外部依存ゼロ・CSP 違反ゼロ・`innerHTML` 不使用が維持されていること。
- 仕様書 7.1 / 7.2 / 7.3 節の 3 パターンすべてでデータ消失せず復旧できること。
- 実装結果を `docs/walkthroughs/walkthrough_08_conflict_fallback_ui.md` に記録すること。
