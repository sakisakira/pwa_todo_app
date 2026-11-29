# Phase 7 実装報告書: 同期エンジン・排他制御・トリガー＆5状態ステータス

- 作成日時: 2026-11-29 12:25
- 最終更新日時: 2026-11-29 13:36（ローカル日時フォーマット関数を `domain/recurrence.js` へ共通化）
- 関連計画: `docs/plans/plan_07_sync_engine.md`（ロードマップ: `docs/plans/plan_00_overall_phases.md` Phase 7）
- 対象仕様書: `docs/spec_v_2_4.md`（6.1, 6.3, 6.4, 7.1, 7.2, 7.3）
- 関連レビュー履歴:
  - `docs/review_histories/review_06_commit_message_format.md`
  - `docs/review_histories/review_10_unify_date_formatters.md`

---

## 1. 変更の意図と要点

- **単一ミューテックス排他制御＋`ETag`/`304`＋厳格直列 Push (`html/js/sync/syncEngine.js`)**:
  - `isSyncing` と `resyncRequested` により同時同期を完全に防止し、同期中にローカル編集が入った場合のみ現在の同期終了後に 1 回だけ追加実行する構造にした（テスト実行時に `304 Not Modified` 返却時のループ継続条件漏れを検知し即座に修正）。
  - `Git Trees API` に `If-None-Match`（`lastTreeETag`）を付与し、リモート未変更かつローカル未変更時はレートリミット消費ゼロで完了。ローカル未同期変更があるときのみ ETag なしで最新 SHA を取得して Push する。
  - GitHub Contents API への書き込みは `Promise.all` を一切使わず、仕様書 6.3 節の順序（**1. 未アップロード画像 → 2. タスク Pull/Push → 3. 削除グループ＆`groups.json` Push → 4. `archiveQueue` 追記 Push → 5. ローカル画像キャッシュ GC ＆メタデータ更新**）で厳格に直列 `await` 実行する。
  - コミットメッセージは決定済み規約（案 B: 英語プレフィックス＋ファイルパス＋グループ表示名併記）を使用。
  - `groups.json` 構文／スキーマエラー時の即時非破壊中断、および `SHA` 不一致時の `mergeConflictedMarkdown()` マージをエンジン側へ組み込み、データ消失を防止した。
  - Private リポジトリ上の未キャッシュ画像をオンデマンドで取得し IndexedDB（`uploaded: true`）へキャッシュする `fetchRemoteAsset()`（同一ファイル名の重複通信抑止付き）を実装した。
- **イベント駆動トリガー＆省エネポーリング (`html/js/sync/syncScheduler.js`)**:
  - 起動時バックグラウンド同期、手動リロードボタン、`visibilitychange` 復帰時（30 秒クールダウン）、`online` 復帰時、ローカル編集後 2.5 秒デバウンス自動 Push、画面表示中（`visible`）のみ 4 分間隔ポーリング（`hidden` で即停止）を実装した。
  - `todoStore.js` でユーザー操作（`localMutation: true`）と同期リロード（`reloadFromStorage()`）を分離し、Pull 反映による無限同期ループを防止した。
- **5 状態ステータスバッジ＆手動リロード UI (`main.js`, `app.css`, `index.html`, `taskList.js`, `settingsModal.js`)**:
  - ヘッダーのステータスバッジを 5 状態（`🔄 同期中...` / `🔴 要対応` / `⚫ オフライン` / `🟡 未同期 (N)` / `🟢 同期済み`）で色分け表示し、タップ時の詳細案内・手動同期導線を接続した。
  - 手動リロードボタン `↻` を有効化し、同期中は回転アニメーション＋二重押下防止にした。

---

## 2. 作成・更新ファイル一覧

### 新規作成（3 ファイル）
- `html/js/sync/syncEngine.js`: 双方向同期エンジン・排他制御・直列 Push・オンデマンド画像キャッシュ・5 状態判定
- `html/js/sync/syncScheduler.js`: デバウンス自動 Push・30 秒クールダウン・オンライン復帰・表示中限定ポーリング
- `tests/syncEngine.test.js`: インメモリ模倣 GitHub サーバーによる同期フロー全検証（8 件）

### 更新（6 ファイル）
- `html/js/storage/todoStore.js`: `onLocalMutation` 分離、`reloadFromStorage()`, `cacheRemoteAsset()`, `hasConflict` 算出を追加
- `html/js/ui/taskList.js`: ローカル未キャッシュ画像のオンデマンド取得連携を追加
- `html/js/ui/settingsModal.js`: 接続成功・初期化完了後の即時同期フックを追加
- `html/index.html`: `#sync-reload-btn` の初期 `disabled` 解除
- `html/css/app.css`: リロード回転アニメーション、5 状態バッジ配色スタイルを追加
- `html/js/main.js`: `syncEngine` / `syncScheduler` 結線、5 状態ステータス表示、起動時バックグラウンド同期、`APP_VERSION = "0.7.0"` 更新

---

## 3. 検証結果

- コマンド: `npm test`（`node --test`、Node.js `v24.13.0`）
  - 結果: **57 passed / 0 failed**（既存 48 件＋Phase 7 新規 8 件＋共通日付フォーマット 1 件）
  - 補足: 初回実行時に「`304 Not Modified` 返却と同時に入った `local_edit` 再同期予約がスキップされる」バグをテストで検知・修正し、全 56 件パスを確認。
- コマンド: `git status --short`
  - 計画通りのファイルのみ変更・追加されており、一時ファイルの混入なし。

---

## 4. 次のステップ

- ユーザーの手元ブラウザ＋実 Private リポジトリでの双方向同期動作確認（自動 Push・手動 Pull・画像アップロード・アーカイブ追記）。
- 問題なければ Phase 8（コンフリクト解決 UI・異常系フォールバック詳細モーダル）の実装計画（`docs/plans/plan_08_conflict_fallback_ui.md`）を作成する。
