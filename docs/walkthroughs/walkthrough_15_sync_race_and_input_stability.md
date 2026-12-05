# 追加実装報告 15: 同期中レース条件の根絶・入力中テキスト保護・サブタスク Enter 安定化（アプリ v1.3.1）

- 作成日時: 2026-12-05 09:35
- 対応計画書: `docs/plans/plan_15_sync_race_and_input_stability.md`
- 対象仕様書: `docs/spec_v_2_5.md`（6.3, 6.4）

---

## 1. 実装サマリー

1 週間の実運用（ドッグフーディング）で見つかった同期・入力まわりの優先バグ 3 件を根本修正し、あわせて MS To Do 移行ツール README に既知の注意点を追記しました。

### 主な変更点

| 種別 | ファイルパス | 内容 |
|---|---|---|
| 更新 | `html/js/sync/syncEngine.js` | タスク Push / Pull / 競合マージ / `groups.json` 再調和・Push の各書き戻し直前に最新 IndexedDB を再読込する CAS 保護を追加。通信中に新しいローカル変更が入った場合は最新 `markdown` を絶対に上書きせず、ベース `sha` のみ更新して `resyncRequested = true` により追従 Push するよう修正 |
| 更新 | `html/js/sync/syncScheduler.js` | 待機中のデバウンス自動 Push タイマーのみ後ろ倒しにする `delayPendingPush()` を追加（アイドル時は何もしない） |
| 更新 | `html/js/ui/taskList.js` | 表示シグネチャ一致時の `render()` スキップ（自分の Push 完了時に DOM・フォーカス・IME 変換中を一切壊さない）、リモート Pull 時の最小下書き復元（`subtaskDrafts`）、IME 変換中 Enter ガード（`compositionstart`/`compositionend`/`isComposing`）＆二重送信防止、入力中コールバック `onUserTyping` を追加 |
| 更新 | `html/js/main.js` | `taskList` の `onUserTyping` を `syncScheduler.delayPendingPush()` へ結線、`APP_VERSION = "1.3.1"` 更新 |
| 更新 | `html/sw.js` | `CACHE_VERSION = "1.3.1"` 更新 |
| 更新 | `tests/syncEngine.test.js` | ① 1 つ目の `PUT` 通信中に 2 つ目を連続入力しても消えずコンフリクトなしで両方 Push されるテスト、② Pull `GET` 通信中のローカル編集が上書きされず保持されるテスト、③ `syncScheduler.delayPendingPush()` のテストを追加（3 件） |
| 更新 | `tools/ms-todo-migrate/README.md` | 既知の仕様・注意点（過去完了済みも含まれる点、Graph API 仕様上 MS To Do の手動並び順は再現されない点）を追記 |
| 更新 | `FUTURE_PLANS.md` | 今回対応したバグ 3 件・README 注意書きを完了済みとして整理 |

---

## 2. 検証結果

- `npm test`: **84 passed / 0 failed**（既存 81 件＋新規回帰テスト 3 件すべてパス）
- 確認事項:
  - `APP_VERSION === CACHE_VERSION === "1.3.1"`、Service Worker プリキャッシュ網羅性、CSP、全自作 JS の `innerHTML` / `eval` 不使用を確認済み。

---

## 3. 実機確認ポイント

1. GitHub Pages へ `html/`（`v1.3.1`）を反映し、スマホ PWA の更新バナーから 1 タップでアップデート。
2. サブタスク入力欄で 1 つ目を追加 → 2〜3 秒かけて 2 つ目を日本語 IME で連続入力しても、自動同期で入力途中の文字が消えず、2 つ目もキャンセルされず両方 GitHub へ同期されること。
3. IME 変換確定 Enter や空入力 Enter を押してもエラーが出ないこと。
