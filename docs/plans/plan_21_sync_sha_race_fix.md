# 実装計画 21: 連続グループ間移動・連続編集時のベース SHA 巻き戻りによる擬似コンフリクト修正（v1.3.8）

- 作成日時: 2026-12-17 09:07
- 対象バージョン: `v1.3.7` → `v1.3.8`
- 仕様変更の有無: なし（同期エンジンの内部競合バグ修正のため `docs/spec_v_2_5.md` の更新は不要）

---

## 1. 背景と特定した根本原因

「タスクのグループ間移動を連続して行ったらコンフリクトした」事象をコード追跡した結果、**複数グループの直列 Push 中にインメモリ `todoStore` の古い `sha` が IndexedDB を上書きしてしまうレースバグ**を特定した。

### 発生メカニズム（再現手順）
1. **移動 1 回目**: タスクを グループ A（`sha: S0`）→ グループ B（`sha: T0`）へ移動すると、A・B 両方が `dirty: true` になり同期サイクル 1 が開始される。
2. **Step 3-2（直列 Push）**:
   - 先にグループ A の `PUT` が成功し、GitHub 側が `S1` になる。`commitGroupSyncResult()` が **IndexedDB の A の `sha` を `S1` に更新**する。
   - 続けてグループ B の `PUT` を実行中（ネットワーク待ち）の段階では、まだ Step 4 の `store.reloadFromStorage()` が走っていないため、**インメモリ `todoStore` 内のグループ A は古い `sha: S0` のまま**になっている。
3. **移動 2 回目（B の Push 中に割り込み）**:
   - ユーザーが続けて グループ A → グループ B へタスク移動すると、`todoStore.moveTaskToGroup()` はインメモリの A（古い `sha: S0`）をそのまま `storage.putGroups([sourceGroup, targetGroup])` で IndexedDB へ書き戻す。
   - **結果、IndexedDB のグループ A の `sha` が `S1` → 古い `S0` へ巻き戻ってしまう。**
4. **フォローアップ同期（サイクル 2）**:
   - サイクル 2 が GitHub の最新ツリー（A = `S1`）とローカルの A（巻き戻った `S0`）を比較し、`remoteSha !== group.sha` と誤判定して **自分自身の変更同士で擬似コンフリクト（`## ⚠️ 競合した変更`）を発生させてしまう**。

※ このレースは `moveTaskToGroup()` に限らず、複数グループ同期中に先行 Push 済みグループへ追加入力・チェック・削除等を行った場合や、`groups.json` Push 中のグループ操作（`manifestMeta.sha` の巻き戻り）でも同様に起こり得る。

---

## 2. 修正方針

### 2.1 Push 完了直後のインメモリベース SHA 即時同期（根本対策）
- `html/js/storage/todoStore.js`:
  - 描画（`emit`）を伴わずにインメモリ状態だけのベース SHA を前進させる軽量メソッドを追加する：
    - `syncGroupBaseSha(groupId, nextSha)`: 該当グループがインメモリにあれば `group.sha = nextSha`、`group.isNew = false` へ即座に更新する。
    - `syncManifestBaseSha(nextSha)`: `manifestMeta.sha = nextSha` へ即座に更新する。
- `html/js/sync/syncEngine.js`:
  - Step 3-2 の `putFileText()` 成功直後（`commitGroupSyncResult()` 実行前）およびマージ採用直後に `store.syncGroupBaseSha?.(group.id, nextSha)` を同期呼び出しする。
  - Step 3-3 の `groups.json` `putFileText()` 成功直後にも `store.syncManifestBaseSha?.(putRes.sha)` を同期呼び出しする。
  - これにより、Step 4 の `reloadFromStorage()` を待たずして後続のローカル操作が常に最新ベース SHA を引き継ぐため、IndexedDB への古い SHA 巻き戻りが起きなくなる。

### 2.2 `commitGroupSyncResult()` のインメモリ差分チェック強化（二重防御）
- `html/js/sync/syncEngine.js`:
  - `commitGroupSyncResult()` 内で `storage.getGroup(group.id)` の結果だけでなく、インメモリ `store.getState().groups` 内の最新 `markdown` とも `snapshotMarkdown` を照合する。
  - `storage.getGroup()` の `await` 待ちの最中に同期的にインメモリ更新が入った極小ウィンドウでも取りこぼさず、`advanceShaOnRace` 時に最新の `markdown` と新しい `nextSha`・`dirty: true` を安全に保持してフォローアップ再同期へ繋ぐ。

### 2.3 （任意・確認事項）移動先グループでの配置位置
- 現在 `addTask()` はリスト先頭（`unshift`）に追加する一方、`moveTaskToGroup()` は末尾（`push`）に追加している。ユーザー希望があれば `unshift` に揃える（計画承認時に確認）。

### 2.4 バージョン更新・回帰テスト
- `html/js/main.js`（`APP_VERSION`）・`html/sw.js`（`CACHE_VERSION`）・`package.json`（`version`）を `"1.3.8"` へ更新する。
- `tests/syncEngine.test.js`:
  - 今回の発生条件をそのまま再現する回帰テストを追加する：
    - 「A → B へタスク移動 1 回目 → 同期開始 → A の PUT 完了後・B の PUT 実行中に A → B へタスク移動 2 回目」を実行し、**コンフリクトが一切発生せず（`detectedConflict === false`）、2 件とも B へ移動し A から消え、`dirtyCount === 0` で同期完了すること**を検証する。

---

## 3. 変更対象ファイル

| ファイル | 変更内容 |
| :--- | :--- |
| `html/js/storage/todoStore.js` | `syncGroupBaseSha()`・`syncManifestBaseSha()` の追加（および希望があれば `moveTaskToGroup` の先頭追加化） |
| `html/js/sync/syncEngine.js` | Push 成功直後のベース SHA 即時同期、`commitGroupSyncResult()` のインメモリ差分チェック強化 |
| `html/js/main.js` | `APP_VERSION` を `"1.3.8"` に更新 |
| `html/sw.js` | `CACHE_VERSION` を `"1.3.8"` に更新 |
| `package.json` | `version` を `"1.3.8"` に更新 |
| `tests/syncEngine.test.js` | 連続グループ間移動レース（A の PUT 完了後・B の PUT 中に 2 回目移動）で擬似コンフリクトが起きない回帰テストを追加 |

---

## 4. 検証計画

1. **自動テスト (`npm test`)**: 新規追加の連続グループ間移動レース回帰テストを含む全テストがパスすること。
2. **実機確認**: グループ A からグループ B へ 2〜3 件のタスクを数秒間隔で連続移動し、同期完了後に擬似コンフリクト（`⚠️ 競合`）が出ずにすべて正しく移動・同期されること。
