// Unit tests for Markdown and groups.json conflict merge logic.

import assert from "node:assert/strict";
import test from "node:test";

import { mergeConflictedMarkdown, mergeGroupsManifest, resolveConflictSection } from "../html/js/domain/merge.js";
import { parseTaskDocument, serializeTaskDocument } from "../html/js/domain/markdown.js";

test("mergeConflictedMarkdown appends only non-duplicate local tasks under a conflict section", () => {
  const remoteMd = `# 買い物リスト

- [ ] 牛乳を買う
- [ ] 卵を買う \`due:2026-11-29\`
`;
  const localMd = `# 買い物リスト

- [ ] 牛乳を買う
- [ ] オフラインで追加したパン \`due:2026-11-28\`
`;

  const result = mergeConflictedMarkdown(remoteMd, localMd, "2026-11-28 11:45");
  assert.equal(result.hasConflict, true);
  assert.equal(result.addedCount, 1);
  assert.equal(
    result.markdown,
    `# 買い物リスト

- [ ] 牛乳を買う
- [ ] 卵を買う \`due:2026-11-29\`

## ⚠️ 競合した変更 (2026-11-28 11:45)
- [ ] オフラインで追加したパン \`due:2026-11-28\`
`,
  );
});

test("mergeConflictedMarkdown skips conflict section when all local tasks already exist remotely", () => {
  const remoteMd = `# インボックス

- [ ] タスクA
- [ ] タスクB
`;
  const localMd = `# インボックス

- [ ] タスクA
`;

  const result = mergeConflictedMarkdown(remoteMd, localMd, "2026-11-28 11:45");
  assert.equal(result.hasConflict, false);
  assert.equal(result.addedCount, 0);
  assert.equal(result.markdown, remoteMd);
});

test("resolveConflictSection merges conflict tasks into main section and removes the heading", () => {
  const conflicted = `# 買い物リスト

- [ ] 牛乳を買う

## ⚠️ 競合した変更 (2026-11-28 11:45)
- [ ] パンを買う
`;
  const doc = parseTaskDocument(conflicted);
  const resolved = resolveConflictSection(doc, 1);

  assert.equal(resolved.sections.length, 1);
  assert.equal(
    serializeTaskDocument(resolved),
    `# 買い物リスト

- [ ] 牛乳を買う
- [ ] パンを買う
`,
  );
  // Original document remains unchanged.
  assert.equal(doc.sections.length, 2);
});

test("mergeGroupsManifest renumbers colliding new local group IDs while preserving slugs", () => {
  const remoteData = {
    nextId: 5,
    groups: [
      { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
      { id: "0004_other", name: "PC側で作成したグループ", file: "tasks/0004_other.md" },
    ],
  };

  const localData = {
    nextId: 5,
    groups: [
      { id: "0001_inbox", name: "メイン受信箱", file: "tasks/0001_inbox.md" },
      { id: "0004_work", name: "スマホ側で作成した仕事", file: "tasks/0004_work.md" },
    ],
  };

  const result = mergeGroupsManifest(remoteData, localData, {
    newGroupIds: ["0004_work"],
    renamedGroupIds: ["0001_inbox"],
  });

  assert.deepEqual(result.data, {
    nextId: 6,
    groups: [
      { id: "0005_work", name: "スマホ側で作成した仕事", file: "tasks/0005_work.md" },
      { id: "0001_inbox", name: "メイン受信箱", file: "tasks/0001_inbox.md" },
      { id: "0004_other", name: "PC側で作成したグループ", file: "tasks/0004_other.md" },
    ],
  });

  assert.deepEqual(result.renumbered, [
    {
      oldId: "0004_work",
      newId: "0005_work",
      oldFile: "tasks/0004_work.md",
      newFile: "tasks/0005_work.md",
    },
  ]);
});

test("mergeGroupsManifest keeps non-colliding new local groups without renumbering", () => {
  const remoteData = {
    nextId: 3,
    groups: [
      { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
      { id: "0002_home", name: "家事", file: "tasks/0002_home.md" },
    ],
  };

  const localData = {
    nextId: 4,
    groups: [
      { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
      { id: "0003", name: "メモ", file: "tasks/0003.md" },
    ],
  };

  const result = mergeGroupsManifest(remoteData, localData, {
    newGroupIds: ["0003"],
  });

  assert.equal(result.renumbered.length, 0);
  assert.deepEqual(result.data, {
    nextId: 4,
    groups: [
      { id: "0003", name: "メモ", file: "tasks/0003.md" },
      { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
      { id: "0002_home", name: "家事", file: "tasks/0002_home.md" },
    ],
  });
});

test("mergeGroupsManifest preserves local group order when preserveLocalOrder is true", () => {
  const remoteData = {
    nextId: 5,
    groups: [
      { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
      { id: "0002_home", name: "家事", file: "tasks/0002_home.md" },
      { id: "0003_work", name: "仕事", file: "tasks/0003_work.md" },
      { id: "0004_remote_new", name: "別端末追加", file: "tasks/0004_remote_new.md" },
    ],
  };

  const localData = {
    nextId: 4,
    groups: [
      { id: "0003_work", name: "仕事", file: "tasks/0003_work.md" },
      { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
      { id: "0002_home", name: "家事", file: "tasks/0002_home.md" },
    ],
  };

  const result = mergeGroupsManifest(remoteData, localData, {
    preserveLocalOrder: true,
  });

  assert.deepEqual(
    result.data.groups.map((g) => g.id),
    ["0003_work", "0001_inbox", "0002_home", "0004_remote_new"],
  );
  assert.equal(result.data.nextId, 5);
});
