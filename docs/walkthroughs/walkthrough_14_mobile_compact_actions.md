# 追加実装報告 14: スマホ 1 行コンパクト化（`…` アクションメニュー集約）＆ iOS Safe Area 調整（アプリ v1.3.0）

- 作成日時: 2026-11-29 20:30
- 対応計画書: `docs/plans/plan_14_mobile_compact_actions.md`
- 対象仕様書: `docs/spec_v_2_5.md`（5.1）

---

## 1. 実装サマリー

スマホ幅（`<= 768px`）におけるタスク・サブタスク・グループ各行の情報密度を高めるため、操作ボタン群を右端の **`…` ボタン経由のアコーディオン展開** に集約し、あわせて iPhone 実機 PWA 向けの上部 Safe Area（ステータスバー被り）対策を実施しました。

### 主な変更点

| 種別 | ファイルパス | 内容 |
|---|---|---|
| 更新 | `html/js/ui/taskList.js` | タスク行・サブタスク行にモバイル用 `…` トグルボタン（`.mobile-more-btn`）を追加。単一展開状態（`openActionKey`）で操作バーを開閉し、`↑` / `↓` 連続移動時は追従、編集・削除・移動等の操作実行時は自動で閉じる挙動を実装 |
| 更新 | `html/js/ui/groupSidebar.js` | グループ行にモバイル用 `…` トグルボタン（`.mobile-more-btn`）と単一展開状態（`openGroupActionId`）を追加 |
| 更新 | `html/css/app.css` | PC 幅（`> 768px`）は従来通り横並び常時表示を維持し、スマホ幅（`<= 768px`）は通常時 `…` ボタンのみ表示・`.is-actions-open` 時のみ下段に操作バーを展開。スマホ向けカード余白・`gap` をスリム化。`.app-header` に `env(safe-area-inset-top)` を追加 |
| 更新 | `html/index.html` | `meta[name="viewport"]` に `viewport-fit=cover` を追加 |
| 更新 | `html/js/main.js` / `html/sw.js` | `APP_VERSION` / `CACHE_VERSION` を **`1.3.0`** へ更新 |
| 更新 | `FUTURE_PLANS.md` | 実施済み項目を整理 |

---

## 2. 検証結果

- `npm test`: **81 passed / 0 failed**
  - `APP_VERSION === CACHE_VERSION === "1.3.0"`、Service Worker プリキャッシュ網羅性、CSP、全自作 JS の `innerHTML` / `eval` 不使用を確認済み。

---

## 3. 実機確認ポイント

1. GitHub Pages へ `html/`（`v1.3.0`）を反映後、スマホ PWA を開いて更新バナーの「更新する」を 1 タップ。
2. スマホ画面でタスク・サブタスク・グループの各行が通常時 1 行（`≡` ＋ `□` ＋ タイトル ＋ `…`）に収まり、1 画面に多くのタスクが表示されること。
3. `…` をタップすると操作ボタン群（`↑ ↓ +子 🖼 ✎ ⇄ ×` 等）が下に展開され、別項目の `…` を押すと前が自動で閉じること。
4. PC ブラウザの広い画面では今まで通りワンクリックで押せる常時横並び表示が維持されていること。
5. iPhone 上部のステータスバーにヘッダーが被らないこと。
