# 実装報告書 21: 連続グループ間移動・連続編集時のベース SHA 巻き戻りによる擬似コンフリクト修正（v1.3.8）

- 作成日時: 2026-12-17 09:14
- 関連計画: `docs/plans/plan_21_sync_sha_race_fix.md`
- 対象バージョン: `v1.3.8`
- 仕様変更の有無: なし

---

## 1. 実施した変更

### 1.1 インメモリベース SHA 即時同期と移動先先頭追加
- `html/js/storage/todoStore.js`:
  - 描画（`emit`）を伴わずにインメモリのベース SHA のみを前進させる `syncGroupBaseSha(groupId, nextSha)` および `syncManifestBaseSha(nextSha)` を追加した。
  - `moveTaskToGroup()` で移動先グループの追加位置を `push` から `unshift`（リスト先頭）へ変更し、`addTask()`・`createGroup()` と一貫した並び順へ統一した。

### 1.2 `syncEngine.js` の SHA 巻き戻り防止と CAS 強化
- `html/js/sync/syncEngine.js`:
  - `commitGroupSyncResult()` で、通常 Push（`advanceShaOnRace: true`）の完了直後に `await storage.getGroup()` より前に同期的に `store.syncGroupBaseSha(group.id, nextSha)` を呼び出し、別グループの Push 中に連続移動・追加入力が入ってもインメモリ側の古い SHA が IndexedDB を巻き戻さないようにした。
  - 競合マージ・通常 Pull（`advanceShaOnRace: false`）の場合は並行編集がないことを確認したうえで `store.syncGroupBaseSha(group.id, nextSha)` を呼び出し、リモート変更を取りこぼさずに後続編集へ最新 SHA を引き継ぐようにした。
  - `commitGroupSyncResult()` の差分チェックで IndexedDB だけでなくインメモリ `store.getState().groups` の `markdown` / `dirty` も併せて照合し、`storage.getGroup()` の `await` 待ち中に発生した同期的な編集割り込みも確実に取りこぼさないようにした。
  - Step 3-3 の `groups.json` Push 成功直後にも `store.syncManifestBaseSha(putRes.sha)` を呼び出すようにした。

### 1.3 バージョン更新・回帰テスト
- `html/js/main.js`（`APP_VERSION`）・`html/sw.js`（`CACHE_VERSION`）・`package.json`（`version`）を `"1.3.8"` へ更新した。
- `tests/syncEngine.test.js`:
  - 「A → B へ移動 1 回目 → 同期開始 → A の PUT 完了後・B の PUT 実行中に A → B へ移動 2 回目」を再現する回帰テストを追加し、`detectedConflict === false`・`dirtyCount === 0`・2 件とも B 先頭側へ正しく移動完了することを検証した。
- `tests/todoStore.test.js`:
  - `moveTaskToGroup()` で移動したタスクが移動先グループの既存タスクより上（先頭）に配置される検証を追加した。

---

## 2. 検証結果

- `npm test`（`node --test`）: **93 passed / 0 failed**
  - 新規追加の連続移動レース回帰テストおよび `tests/pwa.test.js`（バージョン一致 `1.3.8`・プリキャッシュ網羅・CSP・セキュリティ静的検査）を含め全テストがパス。
