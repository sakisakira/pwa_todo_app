// Unit tests for strict Markdown task parsing, serialization, and asset extraction.

import assert from "node:assert/strict";
import test from "node:test";

import {
  extractReferencedAssets,
  extractTrailingMetadata,
  parseTaskDocument,
  serializeDeletedTask,
  serializeTask,
  serializeTaskDocument,
} from "../html/js/domain/markdown.js";

const SPEC_EXAMPLE_MD = `# 買い物リスト

- [ ] 冷蔵庫の掃除 \`due:2026-11-25\`
  - [x] 賞味期限切れをチェック
  - [ ] 棚を拭く
  - ![メモ画像1](../assets/20261126_a1b2c3.jpg)
  - ![メモ画像2](../assets/20261126_d4e5f6.jpg)
- [ ] クレカ引き落とし確認 \`due:2026-12-20\` \`repeat:monthly\`
- [ ] 浄水器のフィルター交換 \`due:2026-12-10\` \`repeat:after-30d\`
- [ ] 洗剤を買う \`due:2026-11-30\`
- [x] 牛乳を買う

## ⚠️ 競合した変更 (2026-11-26 16:30)
- [ ] オフライン端末で編集していたタスク \`due:2026-11-28\`
`;

test("parseTaskDocument and serializeTaskDocument round-trip the specification example exactly", () => {
  const doc = parseTaskDocument(SPEC_EXAMPLE_MD);

  assert.equal(doc.title, "買い物リスト");
  assert.equal(doc.sections.length, 2);
  assert.equal(doc.sections[0].type, "main");
  assert.equal(doc.sections[0].tasks.length, 5);
  assert.equal(doc.sections[1].type, "conflict");
  assert.equal(doc.sections[1].heading, "⚠️ 競合した変更 (2026-11-26 16:30)");
  assert.equal(doc.sections[1].tasks.length, 1);
  assert.deepEqual(doc.warnings, []);

  assert.equal(serializeTaskDocument(doc), SPEC_EXAMPLE_MD);
});

test("extractTrailingMetadata ignores inline backticks in the middle of task titles", () => {
  const meta1 = extractTrailingMetadata("`npm run build` と `due:2026-01-01` を確認する `due:2026-11-30`");
  assert.deepEqual(meta1, {
    title: "`npm run build` と `due:2026-01-01` を確認する",
    due: "2026-11-30",
    repeat: null,
    invalidTokens: [],
  });

  // Accepts reversed trailing order when manually edited, while serializeTask normalizes order.
  const meta2 = extractTrailingMetadata("家賃振込 `repeat:monthly` `due:2026-12-25`");
  assert.deepEqual(meta2, {
    title: "家賃振込",
    due: "2026-12-25",
    repeat: "monthly",
    invalidTokens: [],
  });

  assert.equal(
    serializeTask({ title: meta2.title, completed: false, due: meta2.due, repeat: meta2.repeat }),
    "- [ ] 家賃振込 `due:2026-12-25` `repeat:monthly`",
  );
});

test("parseTaskDocument records warnings for unrecognized lines and malformed trailing metadata", () => {
  const messyMd = `# メモ

- [ ] 牛乳を買う \`due:2026-1-23\`
- [ ] フィルター交換 \`due:2026-02-30\` \`repeat:after-30d\`
- [] チェックボックス崩れ
    - [ ] 4スペースインデント
自由記述のメモ行
`;

  const doc = parseTaskDocument(messyMd);

  // Malformed metadata stays visible in the task title while generating a warning.
  assert.equal(doc.sections[0].tasks.length, 2);
  assert.equal(doc.sections[0].tasks[0].title, "牛乳を買う `due:2026-1-23`");
  assert.equal(doc.sections[0].tasks[0].due, null);
  assert.equal(doc.sections[0].tasks[1].title, "フィルター交換 `due:2026-02-30`");
  assert.equal(doc.sections[0].tasks[1].due, null);
  assert.equal(doc.sections[0].tasks[1].repeat, "after-30d");

  assert.deepEqual(doc.warnings, [
    { line: 3, kind: "invalid_metadata", text: "`due:2026-1-23`" },
    { line: 4, kind: "invalid_metadata", text: "`due:2026-02-30`" },
    { line: 5, kind: "unrecognized_line", text: "- [] チェックボックス崩れ" },
    { line: 6, kind: "unrecognized_line", text: "    - [ ] 4スペースインデント" },
    { line: 7, kind: "unrecognized_line", text: "自由記述のメモ行" },
  ]);
});

test("serializeTaskDocument outputs clean empty template for newly initialized group", () => {
  const emptyDoc = parseTaskDocument("# インボックス\r\n\r\n");
  assert.equal(emptyDoc.title, "インボックス");
  assert.equal(emptyDoc.sections[0].tasks.length, 0);
  assert.equal(serializeTaskDocument(emptyDoc), "# インボックス\n\n");
});

test("extractReferencedAssets collects only local ../assets/ image filenames", () => {
  const assets = extractReferencedAssets(SPEC_EXAMPLE_MD);
  assert.deepEqual([...assets].sort(), ["20261126_a1b2c3.jpg", "20261126_d4e5f6.jpg"]);
});

test("parseTaskDocument and serializeTaskDocument round-trip multiline task notes with blank lines and emojis", () => {
  const mdWithNotes = `# 買い物リスト

- [ ] 冷蔵庫の掃除 \`due:2026-11-25\`
  > まず電源を切って霜取りする 🧊
  >
  > https://example.com/guide
  - [x] 賞味期限切れをチェック
  - ![メモ画像](../assets/20261126_a1b2c3.jpg)
- [ ] メモなしタスク
`;

  const doc = parseTaskDocument(mdWithNotes);
  assert.deepEqual(doc.warnings, []);
  assert.equal(
    doc.sections[0].tasks[0].note,
    "まず電源を切って霜取りする 🧊\n\nhttps://example.com/guide",
  );
  assert.equal(doc.sections[0].tasks[1].note, "");
  assert.equal(serializeTaskDocument(doc), mdWithNotes);

  // Hand-edited Markdown where note lines appear after subtasks/images parses cleanly too.
  const reorderedMd = `# 手編集

- [ ] タスクA
  - [ ] 子1
  > 後ろに書かれたメモ
`;
  const reorderedDoc = parseTaskDocument(reorderedMd);
  assert.deepEqual(reorderedDoc.warnings, []);
  assert.equal(reorderedDoc.sections[0].tasks[0].note, "後ろに書かれたメモ");
  assert.equal(reorderedDoc.sections[0].tasks[0].subtasks.length, 1);
});

test("serializeDeletedTask emits plain bullet with deleted date and preserves note, subtasks, and images", () => {
  const serialized = serializeDeletedTask(
    {
      title: "不要になった買い物",
      completed: false,
      due: "2026-12-20",
      repeat: "weekly",
      note: "別店舗で代用\n\nメモ2行目",
      subtasks: [
        { title: "サイズ確認", completed: false },
        { title: "価格調査", completed: true },
      ],
      images: [{ alt: "売り場写真", path: "../assets/20261215_d4e5f6.jpg" }],
    },
    "2026-12-17",
  );

  assert.equal(
    serialized,
    [
      "- 不要になった買い物 `due:2026-12-20` `repeat:weekly` `deleted:2026-12-17`",
      "  > 別店舗で代用",
      "  >",
      "  > メモ2行目",
      "  - [ ] サイズ確認",
      "  - [x] 価格調査",
      "  - ![売り場写真](../assets/20261215_d4e5f6.jpg)",
    ].join("\n"),
  );
});
