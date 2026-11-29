# Phase 8 実装報告: コンフリクト解決 UI・異常系フォールバック

- 作成日時: 2026-11-29 15:02
- 対応計画書: `docs/plans/plan_08_conflict_fallback_ui.md`
- 関連ロードマップ: `docs/plans/plan_00_overall_phases.md`（Phase 8）
- 対象仕様書: `docs/spec_v_2_4.md`（4, 6.4, 7.1, 7.2, 7.3）

---

## 1. 実装サマリー

仕様書 7.1 / 7.2 / 7.3 節に基づき、複数端末の同時オフライン編集や GitHub 上の手編集ミスが発生してもデータを失わず、アプリ UI から安全に確認・解決・復旧できるフローを実装しました。

### 主な変更点

| 種別 | ファイルパス | 内容 |
|---|---|---|
| 新規 | `html/js/ui/fallbackModal.js` | `groups.json` 破損時の詳細・修復 `<dialog>` モーダル、キャッシュなし初回起動時エラー案内パネル制御、純粋ヘルパー `buildGitHubGroupsEditUrl()` / `isCachelessInitialState()` |
| 新規 | `tests/conflictFallback.test.js` | Markdown 競合解決→同期、新規グループ ID 衝突の自動再採番＋選択・アーカイブ追従、`groups.json` 破損→ローカル継続編集→修復後再同期、GitHub 編集 URL 生成、初回キャッシュなし判定の 5 テストを追加 |
| 更新 | `html/js/storage/todoStore.js` | `resolveConflictSection(groupId, sectionIndex)` 追加、`getState()` に各グループの `hasConflict` と `conflictGroupIds` を追加、`reloadFromStorage()` で再採番後の `selectedGroupId` を保持 |
| 更新 | `html/js/sync/syncEngine.js` | `groups_json_invalid` エラーに構造化情報（`parseKind`, `detail`, `detectedAt`）を付与。`lastError` 残存時の `304 Not Modified` 誤解除を防止。新規グループ再採番時に `uiState.selectedGroupId` を新 ID へ追従し、`renumbered` 結果と `onGroupsRenumbered` 通知を追加 |
| 更新 | `html/js/ui/groupSidebar.js` | 競合を含むグループ行に赤い「⚠️ 競合」バッジと `.has-conflict` スタイルを追加。アクティブグループヘッダーの競合バッジを制御 |
| 更新 | `html/js/ui/taskList.js` | 競合セクションを `.conflict-block` 警告枠で囲み、操作案内・**「解決済み」ボタン**・全タスク削除後（0 件時）のクローズ案内を追加 |
| 更新 | `html/index.html` | `#current-group-conflict-badge`、`#initial-error-panel`、`#groups-error-dialog` を追加 |
| 更新 | `html/css/app.css` | バナー内アクションボタン、グループ赤警告バッジ、競合ブロック警告枠＆「解決済み」ボタン、初回エラー案内パネル、詳細モーダルのスタイルを追加 |
| 更新 | `html/js/main.js` | `createBannerManager` のアクションボタン対応、`fallbackModal` 結線、`🔴 要対応` バッジ押下時の自動遷移（`groups.json` 詳細モーダル／設定モーダル／最初の競合グループへジャンプ）、ID 自動再採番トースト通知、`APP_VERSION = "0.8.0"` 更新 |

---

## 2. 検証結果

### 自動テスト（`npm test`）

- 実行コマンド: `npm test`（`node --test`）
- 結果: **62 passed / 0 failed**（既存 57 件＋Phase 8 新規 5 件すべてパス）
- 新規テスト検証内容（`tests/conflictFallback.test.js`）:
  1. Markdown 競合発生 → 重複タスク削除 → `store.resolveConflictSection()` で `## ` 見出し除去＆残タスク統合 → 同期後にリモートから競合見出しが消え `synced` 状態へ復帰すること
  2. 2 端末オフライン同時グループ作成（`0002` 衝突） → `0003_local` へ自動再採番され、タスクファイル・`groups.json`・`archiveQueue`・選択中グループ ID すべてが整合すること
  3. `groups.json` の構文エラー（末尾カンマ）およびスキーマ不正検知時にローカルキャッシュを保護し、破損中のローカル編集を継続でき、修復後の再同期でエラー解除＋未同期変更の安全 Push が完了すること
  4. `buildGitHubGroupsEditUrl()` が通常ブランチおよび `/`・スペース含有ブランチを安全にエンコードすること
  5. `isCachelessInitialState()` が初回空状態と同期済みキャッシュ／ローカル編集あり状態を正確に判別すること

---

## 3. 実機・ブラウザ確認ポイント（テスト用 Private リポジトリ）

1. **Markdown コンフリクト解決（仕様 7.1）**:
   - GitHub Web 画面で `tasks/0001_inbox.md` に 1 件追記し、アプリ側は DevTools の Network を `Offline` にして同じグループへ別タスクを追加。
   - `Online` に戻して同期すると、サイドバーに赤い「⚠️ 競合」バッジ、上部バナーに「競合グループを開く」、ヘッダーが `🔴 要対応`、タスク領域に赤い競合ブロック枠が表示されること。
   - 不要な重複を削除して**「解決済み」**ボタンを押すと通常リストへ統合され、自動同期後に `🟢 同期済み` へ戻り、GitHub 側の `## ⚠️ 競合した変更 ...` 見出しが消えていること。
2. **新規グループ ID 衝突の自動再採番（仕様 7.2）**:
   - GitHub Web 画面で `groups.json` に次番号グループを追加しつつ、アプリ側オフラインで新規グループを作成 → オンライン復帰同期で自動再採番トーストが表示され、両方のグループが消失せず残ること。
3. **`groups.json` 破損時の安全フォールバック＆復旧（仕様 7.3）**:
   - GitHub Web 画面で `groups.json` に末尾カンマ等を入れて壊し、アプリで `↻` を押下。
   - アプリがクラッシュせず既存キャッシュの閲覧・タスク編集が継続でき、上部バナーの「詳細・修復を開く」または `🔴 要対応` バッジから詳細モーダルが開くこと。
   - モーダル内の「GitHub で groups.json を編集 ↗」リンクから修復後、「修正したので再同期する」を押すとエラーが解除され、破損中に追加したローカル変更も同期されること。
