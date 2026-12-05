# 実装報告書 16: タスク入力欄の下部配置と追加直後の視認性改善（v1.3.2）

- 作成日時: 2026-12-05 10:17
- 関連計画: `docs/plans/plan_16_bottom_task_input.md`
- 対象バージョン: `v1.3.2`
- 仕様変更の有無: なし

---

## 1. 実施した変更

### 1.1 タスク入力欄の下部配置とスティッキー固定
- `html/index.html`:
  - `#add-task-form` を `#task-list-region` の直後（下部）へ移動した。
  - モバイル幅（`<= 768px`）向けの期限日開閉ボタン `#new-task-due-toggle`（`📅`）を追加した。
- `html/css/app.css`:
  - `.main-content` を縦方向 Flex コンテナ（`display: flex; flex-direction: column;`）へ変更し、モバイル表示時の `.app-shell.mobile-view-tasks .main-content` も `display: flex;` に揃えた。
  - `.add-task-form` に `position: sticky; bottom: 0; z-index: 15;`、不透明背景・上境界線・上向きシャドウ・`env(safe-area-inset-bottom)` を適用し、短いリストでは末尾直下に、長いリストでは画面下端に張り付くようにした。
  - モバイル幅（`<= 768px`）では普段 `[ タイトル ] [ 📅 ] [ 追加 ]` の 1 行に収め、`.is-due-open` 時のみ `#new-task-due` を 2 行目へ展開するようにした。
  - `.toast-region` の `bottom` を `calc(80px + env(safe-area-inset-bottom))` に引き上げ、下部入力バーと重ならないようにした。

### 1.2 追加直後の視認性向上とスマホ期限トグル制御
- `html/js/ui/taskList.js`:
  - `#new-task-due-toggle` のクリックで `.is-due-open` と `aria-expanded` を切り替え、期限値がある間は `.has-due` で強調表示し、フォーム送信時にリセットするようにした。
  - フォーム送信時に `pendingAddedReveal` をセットし、直後の `render()` 完了時に以下を実行するようにした。
    - 通常一覧に描画された新タスクカードへ `.is-just-added`（約 1.4 秒の薄青ハイライトアニメーション）を付与し、`scrollIntoView({ behavior: "smooth", block: "nearest" })` で入力欄のすぐ上へ表示する（入力欄のフォーカスは維持）。
    - 未来期限のため「今後の予定」へ折りたたまれた場合は、`details.future-details` へスクロールし、`「<タイトル>」を「今後の予定」へ追加しました` トーストを表示する。
  - 空リスト時の案内文言を「下の入力欄から追加してください。」へ更新した。

### 1.3 バージョンおよびドキュメント更新
- `html/js/main.js`（`APP_VERSION`）および `html/sw.js`（`CACHE_VERSION`）を `"1.3.2"` へ更新した。
- `FUTURE_PLANS.md` の該当項目を対応済みとして整理した。

---

## 2. 検証結果

- `npm test`（`node --test`）: **84 passed / 0 failed**
  - `tests/pwa.test.js`（`APP_VERSION` と `CACHE_VERSION` の一致・プリキャッシュ網羅・CSP・セキュリティ静的検査）を含め全テストがパス。

---

## 3. 実機・ブラウザでの確認ポイント

- PC ブラウザ:
  - 短いグループ（0〜3 件）でリスト直下に入力欄が並び、追加したタスクがすぐ上にハイライト表示されること。
  - 長いグループ（20 件以上）でスクロール中も下部に入力欄が張り付き、途中から追加しても新タスクへスクロール＆ハイライトされること。
  - Enter キーでの連続入力時にフォーカスが維持されること。
- スマホ PWA（iPhone 等）:
  - 下部入力欄が 1 行に収まり、ホームインジケータやトーストと重ならないこと。
  - `📅` ボタンで期限日入力欄を開閉でき、未来期限タスク追加時にトースト通知が出ること。
