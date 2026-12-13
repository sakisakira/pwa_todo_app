// Phase 8 tests: conflict resolution store/sync flow, groups.json ID collision renumbering,
// malformed groups.json fallback & recovery, GitHub edit URL builder, and cacheless state detection.

import assert from "node:assert/strict";
import test from "node:test";

import { createInitialGroupsData, serializeGroupsJson } from "../html/js/domain/groups.js";
import { createMemoryStorageAdapter } from "../html/js/storage/db.js";
import { createTodoStore } from "../html/js/storage/todoStore.js";
import { bytesToBase64, createGitHubStorageClient } from "../html/js/sync/githubClient.js";
import { createSyncEngine } from "../html/js/sync/syncEngine.js";
import {
  buildGitHubGroupsEditUrl,
  isCachelessInitialState,
} from "../html/js/ui/fallbackModal.js";

const TEST_SETTINGS = {
  owner: "example-user",
  repo: "todo-data",
  branch: "main",
  pat: "github_pat_phase8_test",
  patExpiresAt: "2027-01-01",
};

/**
 * Minimal in-memory GitHub REST API simulator for Phase 8 end-to-end conflict/fallback tests.
 */
function createMockRemote(initialFiles = {}) {
  /** @type {Map<string, { sha: string, bytes: Uint8Array }>} */
  const files = new Map();
  let shaCounter = 0;
  let treeVersion = 1;

  const nextSha = () => `sha-${++shaCounter}`;
  const currentEtag = () => `W/"p8-tree-${treeVersion}"`;

  for (const [path, value] of Object.entries(initialFiles)) {
    const bytes =
      value instanceof Uint8Array ? value : new TextEncoder().encode(String(value));
    files.set(path, { sha: nextSha(), bytes });
  }

  const fetchFn = async (url, init = {}) => {
    const urlStr = String(url);
    const method = init.method ?? "GET";
    const headers = /** @type {Record<string, string>} */ (init.headers ?? {});

    if (urlStr.includes("/git/trees/")) {
      if (headers["If-None-Match"] && headers["If-None-Match"] === currentEtag()) {
        return new Response(null, { status: 304, headers: { etag: currentEtag() } });
      }
      const tree = [...files.entries()].map(([path, entry]) => ({
        path,
        sha: entry.sha,
        type: "blob",
        size: entry.bytes.byteLength,
      }));
      return new Response(JSON.stringify({ sha: `tree-${treeVersion}`, tree }), {
        status: 200,
        headers: { "content-type": "application/json", etag: currentEtag() },
      });
    }

    const contentMatch = /\/contents\/([^?]+)/.exec(urlStr);
    if (contentMatch) {
      const repoPath = contentMatch[1]
        .split("/")
        .map((seg) => decodeURIComponent(seg))
        .join("/");

      if (method === "GET") {
        const found = files.get(repoPath);
        if (!found) {
          return new Response(JSON.stringify({ message: "Not Found" }), {
            status: 404,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            path: repoPath,
            sha: found.sha,
            encoding: "base64",
            content: bytesToBase64(found.bytes),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (method === "PUT") {
        const body = JSON.parse(String(init.body ?? "{}"));
        const raw = Buffer.from(body.content, "base64");
        const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
        const sha = nextSha();
        files.set(repoPath, { sha, bytes });
        treeVersion += 1;
        return new Response(JSON.stringify({ content: { path: repoPath, sha } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (method === "DELETE") {
        files.delete(repoPath);
        treeVersion += 1;
        return new Response(JSON.stringify({ commit: { sha: nextSha() } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
    }

    return new Response(JSON.stringify({ message: "Unexpected URL" }), { status: 404 });
  };

  return {
    fetchFn,
    readFileText(path) {
      const entry = files.get(path);
      return entry ? new TextDecoder().decode(entry.bytes) : null;
    },
    setFileText(path, text) {
      files.set(path, { sha: nextSha(), bytes: new TextEncoder().encode(text) });
      treeVersion += 1;
    },
  };
}

test("conflict resolution removes conflict heading, merges remaining tasks, and clears attention status on sync", async () => {
  const remote = createMockRemote({
    "groups.json": serializeGroupsJson(createInitialGroupsData()),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] 共通タスク\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: remote.fetchFn }),
    isOnline: () => true,
    nowDate: () => new Date("2026-11-29T15:00:00+09:00"),
  });

  await engine.init();
  await engine.syncNow("startup");

  // Trigger a Markdown conflict between remote and local edits.
  remote.setFileText(
    "tasks/0001_inbox.md",
    "# インボックス\n\n- [ ] 共通タスク\n- [ ] リモート追加タスク\n",
  );
  await store.addTask("0001_inbox", { title: "不要な重複タスク" });
  await store.addTask("0001_inbox", { title: "残したいローカルタスク" });

  const conflictSync = await engine.syncNow("manual");
  assert.equal(conflictSync.outcome, "synced");
  assert.equal(conflictSync.detectedConflict, true);

  const conflictedState = store.getState();
  assert.equal(conflictedState.hasConflict, true);
  assert.deepEqual(conflictedState.conflictGroupIds, ["0001_inbox"]);
  assert.equal(conflictedState.groups[0].hasConflict, true);
  assert.equal(engine.getStatus().state, "attention");

  // Non-conflict section index is a safe no-op.
  const noop = await store.resolveConflictSection("0001_inbox", 0);
  assert.deepEqual(noop, { resolved: false, mergedTaskCount: 0 });

  // Delete the duplicate task inside the conflict section (prepended order: index 1 is "不要な重複タスク"),
  // then click "解決済み".
  await store.deleteTask("0001_inbox", 1, 1);
  const resolved = await store.resolveConflictSection("0001_inbox", 1);
  assert.deepEqual(resolved, { resolved: true, mergedTaskCount: 1 });

  const afterResolveState = store.getState();
  assert.equal(afterResolveState.hasConflict, false);
  assert.deepEqual(afterResolveState.conflictGroupIds, []);
  assert.equal(afterResolveState.groups[0].hasConflict, false);
  assert.equal(afterResolveState.groups[0].dirty, true);

  // Sync pushes the cleaned Markdown and returns to synced state.
  const cleanSync = await engine.syncNow("manual");
  assert.equal(cleanSync.outcome, "synced");
  assert.equal(engine.getStatus().state, "synced");

  const finalRemoteMd = remote.readFileText("tasks/0001_inbox.md") ?? "";
  assert.doesNotMatch(finalRemoteMd, /^## /m);
  assert.match(finalRemoteMd, /- \[ \] リモート追加タスク/);
  assert.match(finalRemoteMd, /- \[ \] 残したいローカルタスク/);
  assert.doesNotMatch(finalRemoteMd, /不要な重複タスク/);
});

test("groups.json collision auto-renumbers new local group, keeps selection, and updates archive queue", async () => {
  const remote = createMockRemote({
    "groups.json": serializeGroupsJson(createInitialGroupsData()),
    "tasks/0001_inbox.md": "# インボックス\n\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  /** @type {Array<{ oldId: string, newId: string, oldFile: string, newFile: string }>} */
  const notifiedRenumbered = [];

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: remote.fetchFn }),
    isOnline: () => true,
    onGroupsRenumbered: (items) => {
      notifiedRenumbered.push(...items);
    },
  });

  await engine.init();
  await engine.syncNow("startup");

  // Remote device adds group 0002_remote while local device offline-creates 0002_local.
  remote.setFileText(
    "groups.json",
    serializeGroupsJson({
      nextId: 3,
      groups: [
        { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
        { id: "0002_remote", name: "別端末のメモ", file: "tasks/0002_remote.md" },
      ],
    }),
  );
  remote.setFileText("tasks/0002_remote.md", "# 別端末のメモ\n\n- [ ] 別端末のタスク\n");

  const created = await store.createGroup("ローカルメモ", "local");
  assert.equal(created.id, "0002_local");
  assert.equal(store.getState().selectedGroupId, "0002_local");

  await store.addTask("0002_local", { title: "残るタスク" });
  await store.addTask("0002_local", { title: "アーカイブ予定タスク" });
  // Newest task ("アーカイブ予定タスク") is prepended at index 0.
  await store.toggleTask("0002_local", 0, 0);
  await store.archiveCompletedTasks("0002_local", 2026);

  const syncRes = await engine.syncNow("online");
  assert.equal(syncRes.outcome, "synced");
  assert.equal(syncRes.renumbered.length, 1);
  assert.deepEqual(syncRes.renumbered[0], {
    oldId: "0002_local",
    newId: "0003_local",
    oldFile: "tasks/0002_local.md",
    newFile: "tasks/0003_local.md",
  });
  assert.equal(notifiedRenumbered.length, 1);

  // Selection follows the renumbered group ID seamlessly; newly created local group stays at top.
  const finalState = store.getState();
  assert.equal(finalState.selectedGroupId, "0003_local");
  assert.deepEqual(
    finalState.groups.map((g) => g.id),
    ["0003_local", "0001_inbox", "0002_remote"],
  );

  // Remote has both groups intact, renumbered task file, updated groups.json, and aligned archive file.
  assert.match(remote.readFileText("tasks/0002_remote.md") ?? "", /別端末のタスク/);
  assert.match(remote.readFileText("tasks/0003_local.md") ?? "", /残るタスク/);
  assert.match(remote.readFileText("archive/0003_local_2026.md") ?? "", /アーカイブ予定タスク/);
  const remoteManifest = JSON.parse(remote.readFileText("groups.json") ?? "{}");
  assert.equal(remoteManifest.nextId, 4);
  assert.deepEqual(
    remoteManifest.groups.map((g) => g.id),
    ["0003_local", "0001_inbox", "0002_remote"],
  );
});

test("malformed groups.json halts destructive sync, allows cached local editing, and recovers automatically after repair", async () => {
  const remote = createMockRemote({
    "groups.json": serializeGroupsJson(createInitialGroupsData()),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] 既存タスク\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: remote.fetchFn }),
    isOnline: () => true,
  });

  await engine.init();
  await engine.syncNow("startup");
  assert.equal(engine.getStatus().state, "synced");

  // Break groups.json with a manual-edit trailing comma.
  remote.setFileText("groups.json", '{\n  "nextId": 2,\n  "groups": [],\n}');

  const brokenRes = await engine.syncNow("manual");
  assert.equal(brokenRes.outcome, "groups_json_invalid");
  const brokenStatus = engine.getStatus();
  assert.equal(brokenStatus.state, "attention");
  assert.equal(brokenStatus.lastError?.kind, "groups_json_invalid");
  assert.equal(brokenStatus.lastError?.parseKind, "syntax");
  assert.ok(brokenStatus.lastError?.detail);

  // Cached local data remains intact and editable while groups.json is broken.
  assert.equal(store.getState().selectedDocument?.sections[0].tasks[0].title, "既存タスク");
  await store.addTask("0001_inbox", { title: "破損中に追加したローカルタスク" });

  // Retrying sync while still broken keeps the error state and does not push anything.
  const retryBrokenRes = await engine.syncNow("manual");
  assert.equal(retryBrokenRes.outcome, "groups_json_invalid");
  assert.doesNotMatch(remote.readFileText("tasks/0001_inbox.md") ?? "", /破損中に追加/);

  // Schema error is also caught cleanly with parseKind === "schema".
  remote.setFileText("groups.json", '{"nextId": 0, "groups": "not-an-array"}');
  const schemaErrRes = await engine.syncNow("manual");
  assert.equal(schemaErrRes.outcome, "groups_json_invalid");
  assert.equal(engine.getStatus().lastError?.parseKind, "schema");

  // User fixes groups.json on GitHub and clicks "修正したので再同期する".
  remote.setFileText("groups.json", serializeGroupsJson(createInitialGroupsData()));
  const recoveredRes = await engine.syncNow("manual");
  assert.equal(recoveredRes.outcome, "synced");
  assert.equal(engine.getStatus().lastError, null);
  assert.equal(engine.getStatus().state, "synced");

  // Pending local edit made during the outage is safely pushed after recovery.
  assert.match(remote.readFileText("tasks/0001_inbox.md") ?? "", /破損中に追加したローカルタスク/);
});

test("buildGitHubGroupsEditUrl builds safe encoded GitHub edit URLs", () => {
  assert.equal(
    buildGitHubGroupsEditUrl({ owner: "example-user", repo: "my-todo-data", branch: "main" }),
    "https://github.com/example-user/my-todo-data/edit/main/groups.json",
  );
  assert.equal(
    buildGitHubGroupsEditUrl({ owner: "my-org", repo: "my.repo", branch: "feature/v2 sync" }),
    "https://github.com/my-org/my.repo/edit/feature/v2%20sync/groups.json",
  );
  assert.equal(buildGitHubGroupsEditUrl({ owner: "", repo: "r", branch: "main" }), null);
  assert.equal(buildGitHubGroupsEditUrl(null), null);
});

test("isCachelessInitialState distinguishes empty first-launch state from cached or locally edited states", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  const emptyInitialState = store.getState();
  assert.equal(isCachelessInitialState(emptyInitialState, { lastSyncedAt: null }), true);
  assert.equal(
    isCachelessInitialState(emptyInitialState, { lastSyncedAt: "2026-11-29T00:00:00.000Z" }),
    false,
  );
  assert.equal(
    isCachelessInitialState(
      { ...emptyInitialState, manifestMeta: { ...emptyInitialState.manifestMeta, sha: "abc123" } },
      { lastSyncedAt: null },
    ),
    false,
  );

  // Adding a local task means user data exists locally, so cacheless guidance must not hide it.
  await store.addTask("0001_inbox", { title: "オフライン初回タスク" });
  assert.equal(isCachelessInitialState(store.getState(), { lastSyncedAt: null }), false);
});
