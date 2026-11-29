# 追加実装報告 13: タッチ対応 `≡` ドラッグ並び替え（Pointer Events）＆アーカイブ確認ダイアログ（アプリ v1.2.0）

- 作成日時: 2026-11-29 20:03
- 対応計画書: `docs/plans/plan_13_touch_reorder_and_archive_confirm.md`
- 対象仕様書: `docs/spec_v_2_5.md`（5.1, 5.3）

---

## 1. 実装サマリー

iPhone 実機 PWA でのドッグフーディングで見つかった 2 つの操作性・安全性課題を解決しました。

### 主な変更点

| 種別 | ファイルパス | 内容 |
|---|---|---|
| 新規 | `html/js/ui/pointerReorder.js` | Pointer Events（`pointerdown` / `pointermove` / `pointerup` + `setPointerCapture`）による共通 `≡` ハンドル並び替えモジュール（`attachPointerReorder`）と純粋ドロップ先算出関数（`computeDropTargetIndex`）、画面端オートスクロールを実装 |
| 新規 | `tests/pointerReorder.test.js` | `computeDropTargetIndex()` の上下移動・先頭／末尾・元位置（no-op）・異常入力テスト（3 件） |
| 更新 | `html/js/ui/groupSidebar.js` | 旧 HTML5 Drag 実装（`attachHandleDrag`）を削除し、`attachPointerReorder` へ置換 |
| 更新 | `html/js/ui/taskList.js` | 旧 HTML5 Drag 実装（`attachScopedHandleDrag`）を削除し、通常・競合・未来タスクおよびサブタスクすべてを `attachPointerReorder` へ置換。「完了済みを整理」ボタン押下時にグループ名・対象件数を明示する確認ダイアログを追加 |
| 更新 | `html/css/app.css` | `.drag-handle` に iOS 長押し選択・メニュー抑止（`-webkit-user-select: none; -webkit-touch-callout: none; touch-action: none;`）と掴みやすいタッチサイズ調整、青い挿入インジケータ線（`.is-drop-before` / `.is-drop-after`）を追加 |
| 更新 | `html/js/main.js` / `html/sw.js` | `APP_VERSION` / `CACHE_VERSION` を **`1.2.0`** へ更新し、`sw.js` の `PRECACHE_ASSETS` に `./js/ui/pointerReorder.js` を追加 |

---

## 2. 検証結果

- `npm test`: **81 passed / 0 failed**（既存 78 件＋新規 3 件すべてパス）
- 確認事項:
  - `./js/ui/pointerReorder.js` が `html/sw.js` のプリキャッシュに漏れなく含まれ、`CACHE_VERSION === APP_VERSION === "1.2.0"` であることを `tests/pwa.test.js` で検証済み
  - 全自作 JS で `innerHTML` / `eval` 不使用、外部依存ゼロ・CSP 変更ゼロを維持

---

## 3. 実機確認ポイント

1. GitHub Pages へ `html/`（`v1.2.0`）を反映後、スマホ PWA を開くと上部に「🔄 アプリの新しいバージョンが利用可能です［更新する］」バナーが出るので 1 タップで更新（ホーム画面への再登録は不要）。
2. iPhone でグループ・タスク・サブタスクの **`≡` ハンドル** を指で押さえて上下へドラッグすると青い挿入ラインが追従して並び替わり、`≡` 以外の部分をなぞれば従来どおりスムーズに縦スクロールできること。
3. 「完了済みを整理」ボタンを押すと確認ダイアログが出て、キャンセルで誤操作を防げること。
