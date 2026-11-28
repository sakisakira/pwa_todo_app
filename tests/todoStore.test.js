// Unit tests for local-first todoStore operations using the in-memory storage adapter.

import assert from "node:assert/strict";
import test from "node:test";

import { createMemoryStorageAdapter } from "../html/js/storage/db.js";
import { createTodoStore } from "../html/js/storage/todoStore.js";

test("todoStore initializes default 0001_inbox when empty and restores persisted state on reload", async () => {
  const storage = createMemoryStorageAdapter();
  const store1 = createTodoStore(storage, { now: () => "2026-11-28T15:00:00.000Z" });

  const initialState = await store1.init();
  assert.equal(initialState.groups.length, 1);
  assert.equal(initialState.groups[0].id, "0001_inbox");
  assert.equal(initialState.groups[0].name, "インボックス");
  assert.equal(initialState.selectedGroupId, "0001_inbox");
  assert.equal(initialState.manifestMeta.nextId, 2);

  await store1.createGroup("買い物リスト", "shopping");
  await store1.addTask("0002_shopping", { title: "牛乳を買う", due: "2026-11-30" });

  // Simulate full browser reload by creating a fresh store over the same storage adapter.
  const store2 = createTodoStore(storage);
  const restored = await store2.init();
  assert.equal(restored.groups.length, 2);
  assert.equal(restored.selectedGroupId, "0002_shopping");
  assert.equal(restored.selectedDocument?.tasks ?? restored.selectedDocument?.sections[0].tasks.length, 1);
  assert.equal(restored.selectedDocument?.sections[0].tasks[0].title, "牛乳を買う");
  assert.equal(restored.selectedDocument?.sections[0].tasks[0].due, "2026-11-30");
});

test("todoStore supports group create, rename (syncing Markdown H1), reorder, and delete guards", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage, { now: () => "2026-11-28T15:05:00.000Z" });
  await store.init();

  // Deleting the last remaining group must fail.
  await assert.rejects(() => store.deleteGroup("0001_inbox"), /Cannot delete the last remaining group/);

  const work = await store.createGroup("仕事", "work");
  assert.equal(work.id, "0002_work");
  assert.equal(work.isNew, true);
  assert.equal(work.dirty, true);

  await store.renameGroup("0002_work", "プロジェクト業務");
  let state = store.getState();
  const renamedGroup = state.groups.find((g) => g.id === "0002_work");
  assert.equal(renamedGroup?.name, "プロジェクト業務");
  assert.equal(renamedGroup?.renamed, true);
  assert.ok(renamedGroup?.markdown.startsWith("# プロジェクト業務\n\n"));

  await store.reorderGroup(1, 0);
  state = store.getState();
  assert.deepEqual(
    state.groups.map((g) => g.id),
    ["0002_work", "0001_inbox"],
  );

  // Deleting a synced (non-new) group records its ID in deletedGroupIds.
  await store.deleteGroup("0001_inbox");
  state = store.getState();
  assert.deepEqual(
    state.groups.map((g) => g.id),
    ["0002_work"],
  );
  assert.deepEqual(state.manifestMeta.deletedGroupIds, ["0001_inbox"]);
});

test("todoStore handles task and subtask CRUD and reordering", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  await store.addTask("0001_inbox", { title: "タスク1", due: "2026-11-29" });
  await store.addTask("0001_inbox", { title: "タスク2" });
  await store.reorderTask("0001_inbox", 0, 1, 0);

  let tasks = store.getState().selectedDocument?.sections[0].tasks ?? [];
  assert.deepEqual(
    tasks.map((t) => t.title),
    ["タスク2", "タスク1"],
  );

  await store.updateTask("0001_inbox", 0, 0, { title: "タスク2更新", due: "2026-12-01" });
  await store.toggleTask("0001_inbox", 0, 0);
  await store.addSubtask("0001_inbox", 0, 0, "子A");
  await store.addSubtask("0001_inbox", 0, 0, "子B");
  await store.reorderSubtask("0001_inbox", 0, 0, 1, 0);
  await store.toggleSubtask("0001_inbox", 0, 0, 0);
  await store.updateSubtask("0001_inbox", 0, 0, 1, "子A更新");

  tasks = store.getState().selectedDocument?.sections[0].tasks ?? [];
  assert.equal(tasks[0].title, "タスク2更新");
  assert.equal(tasks[0].due, "2026-12-01");
  assert.equal(tasks[0].completed, true);
  assert.deepEqual(tasks[0].subtasks, [
    { title: "子B", completed: true },
    { title: "子A更新", completed: false },
  ]);

  await store.deleteSubtask("0001_inbox", 0, 0, 0);
  await store.deleteTask("0001_inbox", 0, 1);

  tasks = store.getState().selectedDocument?.sections[0].tasks ?? [];
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].subtasks.length, 1);
});

test("moveTaskToGroup preserves subtasks and images and marks both source and destination groups dirty", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage, { now: () => "2026-11-28T15:10:00.000Z" });
  await store.init();
  await store.createGroup("買い物", "shopping");

  // Seed source and destination with clean (dirty: false) state including subtasks and image links.
  await storage.putGroups([
    {
      id: "0001_inbox",
      name: "インボックス",
      file: "tasks/0001_inbox.md",
      order: 0,
      markdown: `# インボックス

- [ ] 冷蔵庫の掃除 \`due:2026-11-25\`
  - [x] 賞味期限チェック
  - ![メモ](../assets/20261126_a1b2c3.jpg)
`,
      sha: "sha-inbox",
      dirty: false,
      isNew: false,
      renamed: false,
      updatedAt: "2026-11-28T15:00:00.000Z",
    },
    {
      id: "0002_shopping",
      name: "買い物",
      file: "tasks/0002_shopping.md",
      order: 1,
      markdown: "# 買い物\n\n",
      sha: "sha-shopping",
      dirty: false,
      isNew: false,
      renamed: false,
      updatedAt: "2026-11-28T15:00:00.000Z",
    },
  ]);

  await store.init();
  await store.moveTaskToGroup("0001_inbox", 0, 0, "0002_shopping");

  const inbox = await storage.getGroup("0001_inbox");
  const shopping = await storage.getGroup("0002_shopping");

  assert.equal(inbox?.dirty, true);
  assert.equal(shopping?.dirty, true);
  assert.equal(inbox?.markdown, "# インボックス\n\n");
  assert.match(shopping?.markdown ?? "", /- \[ \] 冷蔵庫の掃除 `due:2026-11-25`/);
  assert.match(shopping?.markdown ?? "", /  - \[x\] 賞味期限チェック/);
  assert.match(shopping?.markdown ?? "", /  - !\[メモ\]\(\.\.\/assets\/20261126_a1b2c3\.jpg\)/);
});

test("selectedDocument surfaces Markdown parse warnings for UI banner display", async () => {
  const storage = createMemoryStorageAdapter();
  await storage.putGroup({
    id: "0001_inbox",
    name: "インボックス",
    file: "tasks/0001_inbox.md",
    order: 0,
    markdown: "# インボックス\n\n- [ ] 確認 `due:2026-1-23`\n自由メモ行\n",
    sha: null,
    dirty: false,
    isNew: false,
    renamed: false,
    updatedAt: "2026-11-28T15:00:00.000Z",
  });

  const store = createTodoStore(storage);
  const state = await store.init();
  assert.equal(state.selectedDocument?.warnings.length, 2);
});
