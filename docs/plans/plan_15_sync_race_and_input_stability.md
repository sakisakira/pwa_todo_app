# 追加計画 15: 同期中レース条件の根絶・入力中テキスト保護・サブタスク Enter 安定化（アプリ v1.3.1）

- 作成日時: 2026-12-05 09:23
- 対象仕様書: `docs/spec_v_2_5.md`（6.3, 6.4）
- 関連記録: `FUTURE_PLANS.md`（2026-12-05 ドッグフーディング記録）
- 想定実装報告先: `docs/walkthroughs/walkthrough_15_sync_race_and_input_stability.md`

---

## 1. 目的

1 週間の実運用（ドッグフーディング）で判明した「同期と連続入力が重なったときのデータ消失・入力消去バグ」を根本修正し、自動同期の利便性を保ったままストレスなく連続入力できるようにする。あわせて `tools/ms-todo-migrate/README.md` に既知の注意点を追記する。

### 解決する課題
1. **連続入力で 2 つ目がキャンセルされるバグ**
   - 原因：1 つ目の入力から 2.5 秒後に自動 Push が走り、GitHub への `PUT` 通信中にユーザーが 2 つ目を入力すると、`PUT` 完了時に `syncEngine.js` が通信開始時の古い `group.markdown` で IndexedDB を上書きしていた。
2. **入力中の文字列が自動同期で消えるバグ**
   - 原因：自動同期完了時の `store.reloadFromStorage()` が `taskList.render()` を発火し、表示内容に変化がないにも関わらず `<input class="subtask-input">` を含む DOM 全体を再構築していた。
3. **サブタスク入力で Enter を押すとエラーになることがあった問題**
   - 対策：IME 変換確定 Enter（`isComposing`）の誤発火ガード、空送信・連続 Enter による二重送信のガードを強化する。
4. **MS To Do 移行ツール README の既知の注意点追記**
   - ツール本体は改修せず、`tools/ms-todo-migrate/README.md` に過去完了済みタスクの扱いと Graph API の並び順制約を明記する。

---

## 2. 設計方針（シンプルさ重視）

1. **同期中の CAS（Compare-And-Swap）風マージ保護（`html/js/sync/syncEngine.js`）**
   - **タスク Push 完了時**：`putFileText` 成功後に IndexedDB から最新レコード（`storage.getGroup(group.id)`）を再読込する。
     - 通信中にローカル変更がなければ通常どおり `dirty: false, sha: putRes.sha` で保存。
     - 通信中にローカル `markdown` が書き換わっていた（＝2 つ目の連続入力があった）場合、**最新の `markdown` は絶対に上書きせず保持**し、`sha: putRes.sha` のみ最新化・`dirty: true` を維持して `resyncRequested = true` を立て、直後の追従同期で安全に Push する。
   - **タスク Pull / 競合マージ / `groups.json` Push 完了時**：同様に書き戻し直前に最新 IndexedDB を確認し、通信中にローカル編集が入っていたら上書きを回避して再同期へ回す。
2. **差分なし時の `taskList.render()` スキップ＋最小下書き保護（`html/js/ui/taskList.js`）**
   - 複雑なカーソル復元ロジックを避け、**前回描画した表示シグネチャ（選択グループ ID・`markdown`・`lookaheadDays`・グループ一覧 ID/名・今日の日付・UI 開閉状態）** を保持する。
   - 自分の Push 完了など「表示内容が変わらない更新」では `render()` を早期リターンするため、入力欄・フォーカス・IME 変換状態に一切触れない。
   - 万が一リモート Pull で本当に内容が変わった場合の最小保険として、`subtaskDrafts`（`Map<taskKey, string>`）に入力中テキストだけ控えて再描画時に復元する。
3. **入力中のデバウンス自動 Push 延長（`html/js/sync/syncScheduler.js` / `main.js`）**
   - `syncScheduler.delayPendingPush()` を追加（すでに待機中のデバウンスタイマーがある時だけ 2.5 秒リセットする）。
   - タスク入力欄・サブタスク入力欄の `input` イベントでこれを呼び出し、文字を打っている最中に自動同期が割り込みにくくする。
4. **サブタスク入力 Enter の堅牢化（`html/js/ui/taskList.js`）**
   - `compositionstart` / `compositionend` / `event.isComposing` による IME 変換中 Enter の誤送信防止。
   - 送信中の多重 submit ガードと、送信成功時の下書きクリア。
5. **PWA パッチバージョン更新（`v1.3.1`）**
   - `APP_VERSION`（`main.js`）と `CACHE_VERSION`（`sw.js`）を **`1.3.1`** へ更新する。

---

## 3. 更新ファイル一覧（更新 8 ファイル・新規 0 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/js/sync/syncEngine.js` | タスク Push / Pull / 競合マージ / `groups.json` Push の各書き戻し直前に最新 IndexedDB を再確認する CAS 保護を追加（通信中ローカル変更を保持し `resyncRequested = true` で追従 Push） |
| `html/js/sync/syncScheduler.js` | 待機中デバウンスタイマーのみ後ろ倒しにする `delayPendingPush()` を追加 |
| `html/js/ui/taskList.js` | 表示シグネチャ一致時の `render()` スキップ、`subtaskDrafts` による最小下書き保持、IME 変換中 Enter ガード＆二重送信防止、入力中コールバック `onUserTyping` の追加 |
| `html/js/main.js` | `taskList` の `onUserTyping` を `syncScheduler.delayPendingPush()` へ結線、`APP_VERSION = "1.3.1"` 更新 |
| `html/sw.js` | `CACHE_VERSION = "1.3.1"` 更新 |
| `tests/syncEngine.test.js` | **最重要回帰テスト追加**：① 1 つ目の Push 通信中に 2 つ目を連続入力しても 2 つ目が消えず追従 Push で両方リモートに反映されること、② Pull 通信中のローカル編集が上書きされないこと、③ `delayPendingPush()` が待機中タイマーのみ延長すること |
| `tools/ms-todo-migrate/README.md` | 既知の注意点セクションを追加（過去完了済みも含まれる点、Graph API 仕様上 MS To Do の手動並び順が再現されない点） |
| `FUTURE_PLANS.md` | 今回対応するバグ修正・README 追記項目を完了済みとして整理 |

---

## 4. 検証方法

1. **自動テスト（`npm test`）**:
   - `tests/syncEngine.test.js` に追加する「Push 通信中の連続入力テスト」「Pull 通信中のローカル編集保護テスト」「`delayPendingPush()` テスト」を含む全テストがパスすること。
   - `tests/pwa.test.js` で `APP_VERSION === CACHE_VERSION === "1.3.1"`・プリキャッシュ網羅性・`innerHTML` 不使用がパスすること。
2. **実機・ブラウザ確認**:
   - サブタスクを 1 つ目入力 → 2〜3 秒かけて 2 つ目を入力・確定を連続で行い、入力中の文字が消えず、2 つ目もキャンセルされず両方 GitHub へ同期されること。
   - 日本語 IME で変換確定 Enter → 送信 Enter をテンポよく押してもエラーが出ないこと。

---

## 5. 完了条件

- 更新 8 ファイルが計画通りに実装され、`npm test` が全件パスすること。
- 外部依存ゼロ・CSP 変更ゼロ・`innerHTML` 不使用が維持されていること。
- 実装結果を `docs/walkthroughs/walkthrough_15_sync_race_and_input_stability.md` に記録すること。
