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
  assert.equal(work.order, 0);
  // Newly created group is prepended to the top of the list.
  assert.deepEqual(
    store.getState().groups.map((g) => g.id),
    ["0002_work", "0001_inbox"],
  );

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
    ["0001_inbox", "0002_work"],
  );
  assert.equal(state.manifestMeta.reordered, true);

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

  // Newly added tasks are prepended to the top of the main list.
  let tasks = store.getState().selectedDocument?.sections[0].tasks ?? [];
  assert.deepEqual(
    tasks.map((t) => t.title),
    ["タスク2", "タスク1"],
  );

  // Reorder moves index 1 back to index 0, then back again.
  await store.reorderTask("0001_inbox", 0, 1, 0);
  tasks = store.getState().selectedDocument?.sections[0].tasks ?? [];
  assert.deepEqual(
    tasks.map((t) => t.title),
    ["タスク1", "タスク2"],
  );
  await store.reorderTask("0001_inbox", 0, 1, 0);
  tasks = store.getState().selectedDocument?.sections[0].tasks ?? [];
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
      markdown: "# 買い物\n\n- [ ] 既存の買い物タスク\n",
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
  // Moved task is prepended ahead of existing tasks in the destination group.
  const movedIdx = (shopping?.markdown ?? "").indexOf("冷蔵庫の掃除");
  const existingIdx = (shopping?.markdown ?? "").indexOf("既存の買い物タスク");
  assert.ok(movedIdx >= 0 && existingIdx > movedIdx);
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

test("toggleTask splits recurring tasks immediately and undoTaskChange restores safely", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage, { now: () => "2026-11-28T17:15:00.000Z" });
  await store.init();

  await store.addTask("0001_inbox", {
    title: "フィルター交換",
    due: "2026-11-28",
    repeat: "after-30d",
  });
  await store.addSubtask("0001_inbox", 0, 0, "予備を出す");
  await store.toggleSubtask("0001_inbox", 0, 0, 0);

  const toggleResult = await store.toggleTask("0001_inbox", 0, 0, "2026-11-28");
  assert.equal(toggleResult.split, true);
  if (toggleResult.split) {
    assert.equal(toggleResult.nextDue, "2026-12-28");

    const tasksAfterSplit = store.getState().selectedDocument?.sections[0].tasks ?? [];
    assert.equal(tasksAfterSplit.length, 2);
    assert.equal(tasksAfterSplit[0].completed, true);
    assert.equal(tasksAfterSplit[0].repeat, null);
    assert.equal(tasksAfterSplit[0].subtasks[0].completed, true);

    assert.equal(tasksAfterSplit[1].completed, false);
    assert.equal(tasksAfterSplit[1].due, "2026-12-28");
    assert.equal(tasksAfterSplit[1].repeat, "after-30d");
    assert.equal(tasksAfterSplit[1].subtasks[0].completed, false);

    // Undo restores the exact pre-split state when no intervening edits occurred.
    const undone = await store.undoTaskChange(
      "0001_inbox",
      toggleResult.previousMarkdown,
      toggleResult.afterMarkdown,
    );
    assert.equal(undone, true);
    const tasksAfterUndo = store.getState().selectedDocument?.sections[0].tasks ?? [];
    assert.equal(tasksAfterUndo.length, 1);
    assert.equal(tasksAfterUndo[0].completed, false);
    assert.equal(tasksAfterUndo[0].repeat, "after-30d");

    // Re-split, perform another edit, and confirm stale undo is safely rejected.
    const secondSplit = await store.toggleTask("0001_inbox", 0, 0, "2026-11-28");
    assert.equal(secondSplit.split, true);
    await store.addTask("0001_inbox", { title: "別の追加タスク" });
    if (secondSplit.split) {
      const staleUndone = await store.undoTaskChange(
        "0001_inbox",
        secondSplit.previousMarkdown,
        secondSplit.afterMarkdown,
      );
      assert.equal(staleUndone, false);
    }
  }
});

test("setLookaheadDays persists across reloads", async () => {
  const storage = createMemoryStorageAdapter();
  const store1 = createTodoStore(storage);
  await store1.init();
  assert.equal(store1.getState().lookaheadDays, 0);

  await store1.setLookaheadDays(3);
  assert.equal(store1.getState().lookaheadDays, 3);

  const store2 = createTodoStore(storage);
  const restored = await store2.init();
  assert.equal(restored.lookaheadDays, 3);
});

test("archiveCompletedTasks moves completed tasks to archiveQueue and updates dirtyCount", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage, { now: () => "2026-11-28T17:20:00.000Z" });
  await store.init();

  await store.addTask("0001_inbox", { title: "完了タスクA", due: "2026-11-20" });
  await store.addSubtask("0001_inbox", 0, 0, "完了サブタスク");
  await store.toggleSubtask("0001_inbox", 0, 0, 0);
  await store.toggleTask("0001_inbox", 0, 0);
  await store.addTask("0001_inbox", { title: "未完了タスクB" });

  const archived = await store.archiveCompletedTasks("0001_inbox", 2026);
  assert.deepEqual(archived, {
    archivedCount: 1,
    archiveFile: "archive/0001_inbox_2026.md",
  });

  const remaining = store.getState().selectedDocument?.sections[0].tasks ?? [];
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].title, "未完了タスクB");

  const queue = await storage.getAllArchiveQueue();
  assert.equal(queue.length, 1);
  assert.equal(queue[0].groupId, "0001_inbox");
  assert.equal(queue[0].groupName, "インボックス");
  assert.equal(queue[0].archiveFile, "archive/0001_inbox_2026.md");
  assert.equal(queue[0].taskCount, 1);
  assert.match(queue[0].markdownBlock, /- \[x\] 完了タスクA `due:2026-11-20`/);
  assert.match(queue[0].markdownBlock, /  - \[x\] 完了サブタスク/);

  // 1 dirty group + 1 pending archive item = 2
  assert.equal(store.getState().pendingArchiveCount, 1);
  assert.equal(store.getState().dirtyCount, 2);

  // Confirm pendingArchiveCount restores after reload.
  const reloadedStore = createTodoStore(storage);
  const reloadedState = await reloadedStore.init();
  assert.equal(reloadedState.pendingArchiveCount, 1);
  assert.equal(reloadedState.dirtyCount, 2);
});

test("attachTaskImage, removeTaskImage, and runLocalAssetGc manage assets and dirtyCount accurately", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage, { now: () => "2026-11-28T17:55:00.000Z" });
  await store.init();

  await store.addTask("0001_inbox", {
    title: "冷蔵庫チェック",
    due: "2026-11-28",
    repeat: "monthly",
  });

  const blob1 = new Blob(["jpeg-bytes-1"], { type: "image/jpeg" });
  const blob2 = new Blob(["jpeg-bytes-2"], { type: "image/jpeg" });

  await store.attachTaskImage("0001_inbox", 0, 0, {
    filename: "20261128_img001.jpg",
    blob: blob1,
    alt: "写真1",
  });
  await store.attachTaskImage("0001_inbox", 0, 0, {
    filename: "20261128_img002.jpg",
    blob: blob2,
    alt: "写真2",
  });

  // 1 dirty group + 2 unuploaded assets = 3
  assert.equal(store.getState().pendingAssetCount, 2);
  assert.equal(store.getState().dirtyCount, 3);
  assert.ok((await store.getAssetBlob("20261128_img001.jpg")) instanceof Blob);

  // Removing an unuploaded image referenced nowhere else cleans up its local Blob.
  await store.removeTaskImage("0001_inbox", 0, 0, 1);
  assert.equal(await store.getAssetBlob("20261128_img002.jpg"), null);
  assert.equal(store.getState().pendingAssetCount, 1);

  // Split recurring task -> both completed and next task now reference img001.jpg.
  await store.toggleTask("0001_inbox", 0, 0, "2026-11-28");
  // Remove image from completed task only -> next task still references img001.jpg, so Blob must stay.
  await store.removeTaskImage("0001_inbox", 0, 0, 0);
  assert.ok((await store.getAssetBlob("20261128_img001.jpg")) instanceof Blob);

  // Seed an uploaded orphan asset and verify GC removes only the uploaded orphan.
  await storage.putAsset({
    filename: "20261101_old001.jpg",
    blob: new Blob(["old"], { type: "image/jpeg" }),
    uploaded: true,
    size: 3,
    createdAt: "2026-11-01T00:00:00.000Z",
  });
  const gcResult = await store.runLocalAssetGc();
  assert.deepEqual(gcResult.removedFiles, ["20261101_old001.jpg"]);
  assert.equal(await store.getAssetBlob("20261101_old001.jpg"), null);
  assert.ok((await store.getAssetBlob("20261128_img001.jpg")) instanceof Blob);
});

test("attachTaskImage retries filename generation on local collision without overwriting existing asset", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();
  await store.addTask("0001_inbox", { title: "衝突テスト" });

  const firstBlob = new Blob(["first-image"], { type: "image/jpeg" });
  const secondBlob = new Blob(["second-image"], { type: "image/jpeg" });

  const first = await store.attachTaskImage("0001_inbox", 0, 0, {
    filename: "20261128_aaaaaa.jpg",
    blob: firstBlob,
    alt: "1枚目",
  });
  assert.equal(first.filename, "20261128_aaaaaa.jpg");

  // Force the first retry candidate to collide as well, then succeed on the next random value.
  let callCount = 0;
  const deterministicRandom = () => {
    callCount += 1;
    return callCount <= 6 ? 0 : 1 / 36;
  };

  const second = await store.attachTaskImage("0001_inbox", 0, 0, {
    filename: "20261128_aaaaaa.jpg",
    blob: secondBlob,
    alt: "2枚目",
    randomFn: deterministicRandom,
  });

  assert.equal(second.filename, "20261128_bbbbbb.jpg");
  assert.equal(await (await store.getAssetBlob("20261128_aaaaaa.jpg"))?.text(), "first-image");
  assert.equal(await (await store.getAssetBlob("20261128_bbbbbb.jpg"))?.text(), "second-image");
});

test("todoStore supports creating, editing, moving, archiving, and clearing multiline task notes", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage, { now: () => "2026-11-29T19:20:00.000Z" });
  await store.init();

  await store.addTask("0001_inbox", {
    title: "病院予約",
    note: "電話番号: 03-0000-0000\n診察券を持参",
  });

  let task = store.getState().selectedDocument?.sections[0].tasks[0];
  assert.equal(task?.note, "電話番号: 03-0000-0000\n診察券を持参");

  await store.updateTask("0001_inbox", 0, 0, {
    note: "電話番号: 03-0000-0000\n\n保険証も持参",
  });
  task = store.getState().selectedDocument?.sections[0].tasks[0];
  assert.equal(task?.note, "電話番号: 03-0000-0000\n\n保険証も持参");

  // Moving to another group preserves the note.
  const other = await store.createGroup("健康", "health");
  await store.moveTaskToGroup("0001_inbox", 0, 0, other.id);
  await store.selectGroup(other.id);
  assert.equal(
    store.getState().selectedDocument?.sections[0].tasks[0].note,
    "電話番号: 03-0000-0000\n\n保険証も持参",
  );

  // Archiving preserves note lines in archiveQueue markdownBlock.
  await store.toggleTask(other.id, 0, 0);
  await store.archiveCompletedTasks(other.id, 2026);
  const queue = await storage.getAllArchiveQueue();
  assert.match(queue[0].markdownBlock, /  > 電話番号: 03-0000-0000/);
  assert.match(queue[0].markdownBlock, /  > 保険証も持参/);

  // Clearing a note removes `  > ` lines cleanly.
  await store.addTask(other.id, { title: "メモ削除テスト", note: "一時メモ" });
  await store.updateTask(other.id, 0, 0, { note: "   \n  " });
  assert.equal(store.getState().selectedDocument?.sections[0].tasks[0].note, "");
  assert.doesNotMatch(store.getState().selectedGroup?.markdown ?? "", /^  >/m);
});

test("deleteTask and deleteGroup archive deleted tasks non-destructively while skipping empty groups", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage, { now: () => "2026-12-17T12:00:00.000Z" });
  await store.init();

  // Single task deletion enqueues a deleted_task archive item.
  await store.addTask("0001_inbox", {
    title: "単体削除タスク",
    due: "2026-12-20",
    note: "補足メモ",
  });
  await store.deleteTask("0001_inbox", 0, 0, "2026-12-17");

  let queue = await storage.getAllArchiveQueue();
  assert.equal(queue.length, 1);
  assert.equal(queue[0].kind, "deleted_task");
  assert.equal(queue[0].archiveFile, "archive/0001_inbox_2026.md");
  assert.equal(
    queue[0].markdownBlock,
    "- 単体削除タスク `due:2026-12-20` `deleted:2026-12-17`\n  > 補足メモ",
  );

  // Deleting an empty group must NOT enqueue any archive item.
  const emptyGroup = await store.createGroup("空グループ", "empty");
  await store.deleteGroup(emptyGroup.id, "2026-12-17");
  queue = await storage.getAllArchiveQueue();
  assert.equal(queue.length, 1);

  // Deleting a group with both completed and uncompleted tasks archives them under a deletion heading.
  const projectGroup = await store.createGroup("終了プロジェクト", "proj");
  await store.addTask(projectGroup.id, { title: "未完了のまま残ったタスク", due: "2026-12-25" });
  await store.addTask(projectGroup.id, { title: "完了済みタスク" });
  await store.toggleTask(projectGroup.id, 0, 0);
  await store.deleteGroup(projectGroup.id, "2026-12-17");

  queue = await storage.getAllArchiveQueue();
  assert.equal(queue.length, 2);
  const groupArchive = queue[1];
  assert.equal(groupArchive.kind, "deleted_group");
  assert.equal(groupArchive.archiveFile, `archive/${projectGroup.id}_2026.md`);
  assert.equal(groupArchive.taskCount, 2);
  assert.equal(
    groupArchive.markdownBlock,
    [
      "## グループ削除 (2026-12-17)",
      "",
      "- [x] 完了済みタスク",
      "- 未完了のまま残ったタスク `due:2026-12-25` `deleted:2026-12-17`",
    ].join("\n"),
  );
});
