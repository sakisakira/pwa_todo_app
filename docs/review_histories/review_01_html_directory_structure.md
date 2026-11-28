# レビュー・設計変更記録 01: 静的配信ファイルの `html/` ディレクトリ集約

- 日付時刻: 2026-11-28 11:02
- 関連計画:
  - `docs/plans/plan_00_overall_phases.md`
  - `docs/plans/plan_01_foundation.md`

---

## 指摘内容・背景

- Phase 1 計画では `index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/` 等をリポジトリルートに直置きする構成を提案していた。
- ユーザーより「`index.html` などは `html` ディレクトリを作ってそこに置いた方が良いのではないか」との提案あり。
- 運用時はこの開発リポジトリから直接公開するのではなく、専用リポジトリや既存の GitHub Pages ディレクトリ内へコピーして配置する運用を想定していることが確認された。

## 検討結果と対応方針

1. **配信ファイル一式を `html/` 配下へ集約する**
   - `index.html` だけでなく、Service Worker のスコープ制約およびコピー運用のポータビリティを満たすため、静的配信に必要な全ファイル（`index.html`, `manifest.webmanifest`, `sw.js`, `icons/`, `css/`, `js/`）を `html/` 配下に自己完結させて配置する。
   - これにより、`docs/`, `tests/`, `package.json`, `AI_RULES.md` などの開発・管理用ファイルと公開物を明確に分離でき、運用時は `html/` の中身をそのままコピーするだけでデプロイできる。
2. **相対パス参照を徹底する**
   - 既存 GitHub Pages の任意サブディレクトリにコピーしても設定変更なしで動作するよう、`html/` 内の参照はすべて `./` 始まりの相対パスで統一する。
3. **テスト・開発への影響**
   - `tests/` からは `../html/js/...` を直接インポートして `node --test` でテスト可能であり、開発・テスト上の支障はない。

## 反映箇所

- `docs/plans/plan_00_overall_phases.md`: Phase 1 のディレクトリ構成記載を更新。
- `docs/plans/plan_01_foundation.md`: 設計方針・作成ファイル一覧・テスト対象パスを `html/` 集約構成へ更新。
