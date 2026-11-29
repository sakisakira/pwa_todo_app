# 追加計画 13: タッチ対応 `≡` ドラッグ並び替え（Pointer Events）＆アーカイブ確認ダイアログ（アプリ v1.2.0）

- 作成日時: 2026-11-29 19:53
- 対象仕様書: `docs/spec_v_2_5.md`（5.1, 5.3）
- 想定実装報告先: `docs/walkthroughs/walkthrough_13_touch_reorder_and_archive_confirm.md`

---

## 1. 目的

iPhone 実機 PWA でのドッグフーディングで見つかった 2 つの操作性・安全性課題を解決する。

1. **「完了済みを整理（アーカイブ）」の確認ダイアログ追加**：買い物リストのようにチェック済みを残して再利用するグループでの誤タップによる意図しない一括アーカイブを防止する。
2. **iPhone / Android タッチ対応の `≡` ドラッグ並び替え**：iOS Safari / iOS PWA で実質動作しない HTML5 Drag and Drop API を廃止し、**Pointer Events（`pointerdown` / `pointermove` / `pointerup` + `setPointerCapture`）** ベースの共通モジュールへ統一することで、PC・iPhone・Android のすべてで `≡` ハンドルから直感的に並び替えできるようにする。

---

## 2. 設計方針

1. **共通 Pointer Events リオーダーモジュール（`html/js/ui/pointerReorder.js`）**
   - グループ一覧・タスク一覧（通常／未来／競合）・サブタスク一覧の 3 箇所すべてで同一のヘルパーを使い、既存の重複していた HTML5 Drag コード（`attachHandleDrag` / `attachScopedHandleDrag`）を置換してコードを簡潔にする。
   - **ドロップ先インデックス計算（`computeDropTargetIndex`）を純粋関数として分離**し、`tests/pointerReorder.test.js` で境界条件を単体テストする。
   - **iOS Safari / iOS PWA のタッチ干渉対策**：
     - `.drag-handle` に `touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;` を適用し、長押し選択・コンテキストメニュー・縦スクロールとの誤爆を遮断する。
     - `pointerdown` 時に `event.preventDefault()`・`event.stopPropagation()`・`setPointerCapture(pointerId)` を実行し、指がハンドルから外れても追跡を途切れさせない。
     - ドラッグ中は元要素を半透明強調（`.is-dragging`）し、挿入先アイテムの上端／下端に青い挿入インジケータ線（`.is-drop-before` / `.is-drop-after`）をリアルタイム表示する。
     - 指が画面上下端（端から 56px 以内）に近づいた場合は緩やかにオートスクロールし、長いリストでもドラッグ移動できるようにする。
     - `pointerup` / `pointercancel` / `lostpointercapture` で必ずすべての状態・タイマー・CSS クラスを解放する。
   - タップ領域を iPhone の指でも掴みやすいサイズへ少し広げる（`min-width: 32px; min-height: 36px` 程度）。
2. **アーカイブ実行前の確認ダイアログ（`html/js/ui/taskList.js`）**
   - 既存のグループ削除確認・設定クリア確認と同じ `window.confirm` パターンを採用し、対象グループ名と完了済み件数を明示して確認する。
3. **PWA キャッシュ更新（`v1.2.0`）**
   - 新規モジュール `./js/ui/pointerReorder.js` を `html/sw.js` の `PRECACHE_ASSETS` へ登録し、`APP_VERSION` / `CACHE_VERSION` を **`1.2.0`** へ統一する。

---

## 3. 作成・更新ファイル一覧

### 新規作成（2 ファイル）

| ファイルパス | 役割 |
|---|---|
| `html/js/ui/pointerReorder.js` | Pointer Events ベースの共通 `≡` ハンドル並び替えコントローラ（`attachPointerReorder`）および純粋インデックス計算関数（`computeDropTargetIndex`） |
| `tests/pointerReorder.test.js` | `computeDropTargetIndex()` の上下移動・先頭／末尾・元の位置（no-op）・境界値テスト |

### 更新（6 ファイル）

| ファイルパス | 変更内容 |
|---|---|
| `html/js/ui/groupSidebar.js` | HTML5 Drag 実装（`attachHandleDrag`）を `attachPointerReorder` へ置換 |
| `html/js/ui/taskList.js` | HTML5 Drag 実装（`attachScopedHandleDrag`）を `attachPointerReorder` へ置換（通常タスク・競合タスク・未来タスク・サブタスク）。「完了済みを整理」ボタン押下時の確認ダイアログを追加 |
| `html/css/app.css` | `.drag-handle` の iOS タッチ保護（`-webkit-user-select: none; -webkit-touch-callout: none;`）＆モバイル掴みやすさ調整、挿入ライン `.is-drop-before` / `.is-drop-after` スタイル追加 |
| `html/js/main.js` | `APP_VERSION = "1.2.0"` 更新 |
| `html/sw.js` | `CACHE_VERSION = "1.2.0"` 更新、`PRECACHE_ASSETS` へ `./js/ui/pointerReorder.js` を追加 |

---

## 4. 検証方法

1. **自動テスト（`npm test`）**:
   - 新設 `tests/pointerReorder.test.js` および既存 78 テスト（`pwa.test.js` のプリキャッシュ網羅性・`1.2.0` 一致・`innerHTML` 不使用含む）が全件パスすること。
2. **実機・ブラウザ確認**:
   - **iPhone PWA / PC ブラウザ**: グループ・タスク・サブタスクそれぞれの `≡` ハンドルを指（またはマウス）で押さえて上下にドラッグすると青い挿入ラインが追従し、離した位置に並び替わること。`≡` 以外の部分を指でなぞった場合は従来通りスムーズに縦スクロールできること。
   - **完了済みを整理**: ボタン押下で確認ダイアログが表示され、「キャンセル」で何も起きず、「OK」で対象グループのみアーカイブされること。

---

## 5. 完了条件

- 新規 2 ファイル・更新 6 ファイルが計画通りに実装され、`npm test` が全件パスすること。
- 外部依存ゼロ・CSP 変更ゼロ・`innerHTML` 不使用・Service Worker プリキャッシュ網羅が維持されていること。
- 実装結果を `docs/walkthroughs/walkthrough_13_touch_reorder_and_archive_confirm.md` に記録すること。
