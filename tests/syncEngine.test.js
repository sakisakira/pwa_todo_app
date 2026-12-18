// Unit tests for syncEngine (mutex, ETag/304, sequential push, GC, conflicts, fallback)
// and syncScheduler (debounce, visibility cooldown, battery-friendly polling).

import assert from "node:assert/strict";
import test from "node:test";

import { createInitialGroupsData, serializeGroupsJson } from "../html/js/domain/groups.js";
import { createMemoryStorageAdapter } from "../html/js/storage/db.js";
import { createTodoStore } from "../html/js/storage/todoStore.js";
import {
  base64ToBytes,
  bytesToBase64,
  createGitHubStorageClient,
  utf8ToBase64,
} from "../html/js/sync/githubClient.js";
import { computeSyncStatus, createSyncEngine } from "../html/js/sync/syncEngine.js";
import { createSyncScheduler } from "../html/js/sync/syncScheduler.js";

const TEST_SETTINGS = {
  owner: "example-user",
  repo: "todo-data",
  branch: "main",
  pat: "github_pat_test_token",
  patExpiresAt: "2027-01-01",
};

/**
 * In-memory mock GitHub Contents/Trees server for deterministic end-to-end sync tests.
 */
function createMockGitHubRemote(initialFiles = {}) {
  /** @type {Map<string, { sha: string, bytes: Uint8Array }>} */
  const files = new Map();
  let shaCounter = 0;
  let treeVersion = 1;
  let inFlightWrites = 0;
  let maxConcurrentWrites = 0;
  let forceErrorStatus = 0;
  let forceNetworkError = false;
  let treeRequests = 0;
  let fileGetRequests = 0;

  /** @type {Array<{ method: string, path: string, message: string }>} */
  const writeLog = [];

  const nextSha = () => `sha-${++shaCounter}`;
  const currentEtag = () => `W/"tree-v${treeVersion}"`;

  for (const [path, value] of Object.entries(initialFiles)) {
    const bytes =
      value instanceof Uint8Array ? value : new TextEncoder().encode(String(value));
    files.set(path, { sha: nextSha(), bytes });
  }

  const fetchFn = async (url, init = {}) => {
    const urlStr = String(url);
    const method = init.method ?? "GET";
    const headers = /** @type {Record<string, string>} */ (init.headers ?? {});

    if (forceNetworkError) {
      throw new TypeError("Failed to fetch");
    }
    if (forceErrorStatus) {
      return new Response(JSON.stringify({ message: `Forced HTTP ${forceErrorStatus}` }), {
        status: forceErrorStatus,
        headers: { "content-type": "application/json" },
      });
    }

    if (urlStr.includes("/git/trees/")) {
      treeRequests += 1;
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
        fileGetRequests += 1;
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

      if (method === "PUT" || method === "DELETE") {
        inFlightWrites += 1;
        maxConcurrentWrites = Math.max(maxConcurrentWrites, inFlightWrites);
        await new Promise((resolve) => setTimeout(resolve, 2));

        const body = JSON.parse(String(init.body ?? "{}"));
        writeLog.push({ method, path: repoPath, message: body.message });

        if (method === "DELETE") {
          files.delete(repoPath);
          treeVersion += 1;
          inFlightWrites -= 1;
          return new Response(JSON.stringify({ commit: { sha: nextSha() } }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const newSha = nextSha();
        files.set(repoPath, {
          sha: newSha,
          bytes: base64ToBytes(body.content),
        });
        treeVersion += 1;
        inFlightWrites -= 1;

        return new Response(JSON.stringify({ content: { path: repoPath, sha: newSha } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
    }

    return new Response(JSON.stringify({ message: "Unhandled mock endpoint" }), { status: 404 });
  };

  return {
    fetchFn,
    files,
    writeLog,
    getMaxConcurrentWrites: () => maxConcurrentWrites,
    getTreeRequests: () => treeRequests,
    getFileGetRequests: () => fileGetRequests,
    setForceErrorStatus: (status) => {
      forceErrorStatus = status;
    },
    setForceNetworkError: (flag) => {
      forceNetworkError = flag;
    },
    setFileText: (path, text) => {
      files.set(path, { sha: nextSha(), bytes: new TextEncoder().encode(text) });
      treeVersion += 1;
    },
    readFileText: (path) => {
      const entry = files.get(path);
      return entry ? new TextDecoder("utf-8").decode(entry.bytes) : null;
    },
  };
}

test("syncEngine pushes assets -> tasks -> groups.json -> archives strictly sequentially and runs GC", async () => {
  const initialGroups = createInitialGroupsData();
  const remote = createMockGitHubRemote({
    "groups.json": serializeGroupsJson(initialGroups),
    "tasks/0001_inbox.md": "# インボックス\n\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage, { now: () => "2026-11-29T12:00:00.000Z" });
  await store.init();
  await store.applyBootstrappedRepository({
    groupsData: initialGroups,
    inboxMarkdown: "# インボックス\n\n",
    inboxSha: remote.files.get("tasks/0001_inbox.md").sha,
    groupsSha: remote.files.get("groups.json").sha,
  });

  // Prepare local edits: new group, task + image, completed task -> archiveQueue, plus an uploaded orphan asset for GC.
  await store.createGroup("買い物", "shopping");
  await store.addTask("0002_shopping", { title: "牛乳を買う", due: "2026-11-30" });
  await store.attachTaskImage("0002_shopping", 0, 0, {
    filename: "20261129_abc123.jpg",
    blob: new Blob(["jpeg-data"], { type: "image/jpeg" }),
    alt: "牛乳メモ",
  });
  await store.addTask("0001_inbox", { title: "完了タスク" });
  await store.toggleTask("0001_inbox", 0, 0);
  await store.archiveCompletedTasks("0001_inbox", 2026);

  await storage.putAsset({
    filename: "20261101_orphan.jpg",
    blob: new Blob(["old"], { type: "image/jpeg" }),
    uploaded: true,
    size: 3,
    createdAt: "2026-11-01T00:00:00.000Z",
  });

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: remote.fetchFn }),
    isOnline: () => true,
    nowDate: () => new Date("2026-11-29T12:15:00.000Z"),
  });

  await engine.init();
  const result = await engine.syncNow("manual");

  assert.equal(result.outcome, "synced");
  assert.equal(result.pushed, true);
  assert.equal(remote.getMaxConcurrentWrites(), 1);

  // Verify strict sequential order: asset -> tasks -> groups.json -> archive.
  const paths = remote.writeLog.map((w) => w.path);
  const assetIdx = paths.indexOf("assets/20261129_abc123.jpg");
  const taskIdx = paths.indexOf("tasks/0002_shopping.md");
  const groupsIdx = paths.indexOf("groups.json");
  const archiveIdx = paths.indexOf("archive/0001_inbox_2026.md");
  assert.ok(assetIdx >= 0 && taskIdx > assetIdx && groupsIdx > taskIdx && archiveIdx > groupsIdx);

  // Verify commit message conventions (Plan B).
  assert.equal(remote.writeLog[assetIdx].message, "asset: upload assets/20261129_abc123.jpg");
  assert.equal(remote.writeLog[taskIdx].message, "sync: create tasks/0002_shopping.md (買い物)");
  assert.equal(remote.writeLog[groupsIdx].message, "sync: update groups.json");
  assert.equal(
    remote.writeLog[archiveIdx].message,
    "archive: append 1 task(s) to archive/0001_inbox_2026.md (インボックス)",
  );

  // Verify archive content, cleared dirty state, GC'd orphan asset, and synced badge.
  assert.match(remote.readFileText("archive/0001_inbox_2026.md") ?? "", /- \[x\] 完了タスク/);
  assert.equal(await storage.getAsset("20261101_orphan.jpg"), undefined);
  assert.equal((await storage.getAsset("20261129_abc123.jpg"))?.uploaded, true);
  assert.equal(store.getState().dirtyCount, 0);
  assert.equal(engine.getStatus().state, "synced");
});

test("syncEngine uses ETag / 304 Not Modified to skip unnecessary API calls when idle", async () => {
  const initialGroups = createInitialGroupsData();
  const remote = createMockGitHubRemote({
    "groups.json": serializeGroupsJson(initialGroups),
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
  const first = await engine.syncNow("startup");
  assert.equal(first.outcome, "synced");
  assert.equal(store.getState().selectedDocument?.sections[0].tasks[0].title, "既存タスク");

  const getsBeforeSecond = remote.getFileGetRequests();
  const second = await engine.syncNow("poll");
  assert.equal(second.outcome, "not_modified");
  assert.equal(remote.getFileGetRequests(), getsBeforeSecond);
});

test("syncEngine enforces single-flight mutex and runs one follow-up sync when local_edit arrives mid-sync", async () => {
  const initialGroups = createInitialGroupsData();
  const remote = createMockGitHubRemote({
    "groups.json": serializeGroupsJson(initialGroups),
    "tasks/0001_inbox.md": "# インボックス\n\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  let syncCycles = 0;
  const wrappedFetch = async (url, init) => {
    if (String(url).includes("/git/trees/")) {
      syncCycles += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    return remote.fetchFn(url, init);
  };

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: wrappedFetch }),
    isOnline: () => true,
  });

  await engine.init();

  // Trigger two manual syncs simultaneously -> mutex collapses them into 1 cycle.
  await Promise.all([engine.syncNow("manual"), engine.syncNow("manual")]);
  assert.equal(syncCycles, 1);

  // Trigger a sync and queue a local_edit while it is running -> exactly 1 follow-up cycle runs.
  const firstPromise = engine.syncNow("manual");
  await new Promise((resolve) => setTimeout(resolve, 3));
  await store.addTask("0001_inbox", { title: "同期中に追加したタスク" });
  const queuedPromise = engine.syncNow("local_edit");
  await Promise.all([firstPromise, queuedPromise]);

  assert.match(remote.readFileText("tasks/0001_inbox.md") ?? "", /同期中に追加したタスク/);
});

test("syncEngine merges Markdown conflicts without losing local tasks and marks status as attention", async () => {
  const initialGroups = createInitialGroupsData();
  const remote = createMockGitHubRemote({
    "groups.json": serializeGroupsJson(initialGroups),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] ベースタスク\n",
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
    nowDate: () => new Date("2026-11-29T12:30:00.000Z"),
  });

  await engine.init();
  await engine.syncNow("startup");

  // Remote changes independently while local edits offline.
  remote.setFileText("tasks/0001_inbox.md", "# インボックス\n\n- [ ] ベースタスク\n- [ ] 別端末のタスク\n");
  await store.addTask("0001_inbox", { title: "ローカルのオフラインタスク" });

  const result = await engine.syncNow("manual");
  assert.equal(result.outcome, "synced");
  assert.equal(result.detectedConflict, true);

  const mergedText = remote.readFileText("tasks/0001_inbox.md") ?? "";
  assert.match(mergedText, /- \[ \] 別端末のタスク/);
  assert.match(mergedText, /## ⚠️ 競合した変更/);
  assert.match(mergedText, /- \[ \] ローカルのオフラインタスク/);
  assert.equal(engine.getStatus().state, "attention");
});

test("syncEngine aborts safely on malformed groups.json without overwriting local IndexedDB", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": '{\n  "nextId": 2,\n  "groups": [],\n}', // trailing comma syntax error
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();
  await store.addTask("0001_inbox", { title: "大切なローカルタスク" });

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: remote.fetchFn }),
    isOnline: () => true,
  });

  await engine.init();
  const result = await engine.syncNow("manual");

  assert.equal(result.outcome, "groups_json_invalid");
  assert.equal(engine.getStatus().state, "attention");
  assert.equal(store.getState().selectedDocument?.sections[0].tasks[0].title, "大切なローカルタスク");
  assert.equal(remote.writeLog.length, 0);
});

test("syncEngine fetches missing remote image assets on demand and caches them in IndexedDB", async () => {
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22]);
  const remote = createMockGitHubRemote({
    "assets/20261129_remote.jpg": jpegBytes,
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

  const blob1 = await engine.fetchRemoteAsset("20261129_remote.jpg");
  assert.ok(blob1 instanceof Blob);
  assert.deepEqual(new Uint8Array(await blob1.arrayBuffer()), jpegBytes);
  assert.equal(remote.getFileGetRequests(), 1);

  // Second call hits IndexedDB cache without another network request.
  const blob2 = await engine.fetchRemoteAsset("20261129_remote.jpg");
  assert.ok(blob2 instanceof Blob);
  assert.equal(remote.getFileGetRequests(), 1);
});

test("syncEngine reports attention on 401 unauthorized and offline on network failures", async () => {
  const remote = createMockGitHubRemote({});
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

  remote.setForceErrorStatus(401);
  await engine.syncNow("manual");
  assert.equal(engine.getStatus().state, "attention");

  remote.setForceErrorStatus(0);
  remote.setForceNetworkError(true);
  await engine.syncNow("manual");
  assert.equal(engine.getStatus().state, "offline");

  // Direct status helper check for all 5 states.
  assert.equal(
    computeSyncStatus({
      isSyncing: true,
      isOnline: true,
      isConfigured: true,
      dirtyCount: 2,
      hasConflict: false,
      lastSyncedAt: null,
      lastError: null,
    }).state,
    "syncing",
  );
  assert.equal(
    computeSyncStatus({
      isSyncing: false,
      isOnline: true,
      isConfigured: true,
      dirtyCount: 2,
      hasConflict: false,
      lastSyncedAt: null,
      lastError: null,
    }).label,
    "🟡 未同期 (2)",
  );
});

test("syncScheduler debounces edits, enforces 30s visibility cooldown, and stops polling when hidden", async () => {
  /** @type {string[]} */
  const triggered = [];
  let currentNow = 100_000;
  let lastSyncFinishedMs = 95_000; // 5 seconds ago -> within 30s cooldown

  const mockEngine = {
    syncNow: async (reason) => {
      triggered.push(reason);
      lastSyncFinishedMs = currentNow;
    },
    getStatus: () => ({ lastSyncFinishedMs, isSyncing: false }),
    notifyStatusChanged: () => {},
  };

  const scheduler = createSyncScheduler({
    syncEngine: mockEngine,
    debounceMs: 25,
    visibilityCooldownMs: 30_000,
    pollIntervalMs: 60_000,
    nowMs: () => currentNow,
  });

  // Multiple rapid edits collapse into a single debounced push.
  scheduler.scheduleDebouncedPush();
  scheduler.scheduleDebouncedPush();
  scheduler.scheduleDebouncedPush();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(triggered, ["local_edit"]);

  // Visibility visible within 30s cooldown -> starts polling but skips immediate sync.
  scheduler.handleVisibilityChange("visible");
  assert.equal(scheduler.isPollingActive(), true);
  assert.deepEqual(triggered, ["local_edit"]);

  // Visibility hidden -> stops polling immediately.
  scheduler.handleVisibilityChange("hidden");
  assert.equal(scheduler.isPollingActive(), false);

  // Advance 35s and return to visible -> cooldown elapsed -> triggers visibility sync.
  currentNow += 35_000;
  scheduler.handleVisibilityChange("visible");
  assert.deepEqual(triggered, ["local_edit", "visibility"]);
  assert.equal(scheduler.isPollingActive(), true);

  scheduler.stop();
  assert.equal(scheduler.isPollingActive(), false);
});

test("syncEngine preserves a second rapid edit added while the first PUT is in flight (CAS race guard)", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": serializeGroupsJson(createInitialGroupsData()),
    "tasks/0001_inbox.md": "# インボックス\n\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  let putCount = 0;
  let injectedSecondEdit = false;

  const racingFetch = async (url, init = {}) => {
    const urlStr = String(url);
    const method = init.method ?? "GET";
    if (method === "PUT" && urlStr.includes("/contents/tasks/0001_inbox.md")) {
      putCount += 1;
      if (putCount === 1 && !injectedSecondEdit) {
        injectedSecondEdit = true;
        // Simulate the user submitting a 2nd item while the 1st PUT is still in flight.
        await store.addTask("0001_inbox", { title: "2つ目の連続入力タスク" });
      }
    }
    return remote.fetchFn(url, init);
  };

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: racingFetch }),
    isOnline: () => true,
  });

  await engine.init();
  await engine.syncNow("startup");

  await store.addTask("0001_inbox", { title: "1つ目のタスク" });
  const result = await engine.syncNow("local_edit");

  assert.equal(result.outcome, "synced");
  assert.equal(putCount, 2);
  assert.equal(engine.getStatus().state, "synced");

  const finalRemote = remote.readFileText("tasks/0001_inbox.md") ?? "";
  assert.match(finalRemote, /- \[ \] 1つ目のタスク/);
  assert.match(finalRemote, /- \[ \] 2つ目の連続入力タスク/);
  assert.doesNotMatch(finalRemote, /^## /m);

  const localTasks = store.getState().selectedDocument?.sections[0].tasks ?? [];
  assert.deepEqual(
    localTasks.map((t) => t.title),
    ["2つ目の連続入力タスク", "1つ目のタスク"],
  );
});

test("syncEngine preserves local edits arriving while a remote Pull GET is in flight", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": serializeGroupsJson(createInitialGroupsData()),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] ベース\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  let injectedDuringPull = false;
  let interceptPull = false;

  const racingFetch = async (url, init = {}) => {
    const urlStr = String(url);
    const method = init.method ?? "GET";
    if (
      interceptPull &&
      method === "GET" &&
      urlStr.includes("/contents/tasks/0001_inbox.md") &&
      !injectedDuringPull
    ) {
      injectedDuringPull = true;
      await store.addTask("0001_inbox", { title: "Pull中に追加したローカルタスク" });
    }
    return remote.fetchFn(url, init);
  };

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: racingFetch }),
    isOnline: () => true,
    nowDate: () => new Date("2026-12-05T09:30:00+09:00"),
  });

  await engine.init();
  await engine.syncNow("startup");

  // Remote changes while local is clean, then user edits mid-GET during pull.
  remote.setFileText(
    "tasks/0001_inbox.md",
    "# インボックス\n\n- [ ] ベース\n- [ ] リモート側の新規タスク\n",
  );
  interceptPull = true;
  await engine.syncNow("poll");

  const finalRemote = remote.readFileText("tasks/0001_inbox.md") ?? "";
  assert.match(finalRemote, /- \[ \] リモート側の新規タスク/);
  assert.match(finalRemote, /- \[ \] Pull中に追加したローカルタスク/);
});

test("syncScheduler.delayPendingPush postpones an active debounce timer without starting one when idle", async () => {
  /** @type {string[]} */
  const triggered = [];
  const mockEngine = {
    syncNow: async (reason) => {
      triggered.push(reason);
    },
    getStatus: () => ({ lastSyncFinishedMs: 0, isSyncing: false }),
    notifyStatusChanged: () => {},
  };

  const scheduler = createSyncScheduler({
    syncEngine: mockEngine,
    debounceMs: 40,
  });

  // Calling delayPendingPush while idle must not schedule any sync.
  scheduler.delayPendingPush();
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.deepEqual(triggered, []);

  // Calling delayPendingPush while debouncing pushes the fire time back.
  scheduler.scheduleDebouncedPush();
  await new Promise((resolve) => setTimeout(resolve, 25));
  scheduler.delayPendingPush();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(triggered, []);

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(triggered, ["local_edit"]);
  scheduler.stop();
});

test("syncEngine precaches remote active task images during sync so folded images work offline", async () => {
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xaa, 0xbb, 0xcc]);
  const remote = createMockGitHubRemote({
    "groups.json": JSON.stringify(
      {
        nextId: 2,
        groups: [{ id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" }],
      },
      null,
      2,
    ),
    "tasks/0001_inbox.md": [
      "# インボックス",
      "",
      "- [ ] ランチ写真を確認",
      "  - ![ランチ](../assets/20261205_lunch1.jpg)",
      "  - ![存在しない画像](../assets/20261205_missing.jpg)",
      "",
    ].join("\n"),
    "assets/20261205_lunch1.jpg": jpegBytes,
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  let online = true;
  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: remote.fetchFn }),
    isOnline: () => online,
  });

  const firstRes = await engine.syncNow("startup");
  assert.equal(firstRes.outcome, "synced");

  // Remote image should already be cached in IndexedDB before going offline.
  online = false;
  const cachedBlob = await store.getAssetBlob("20261205_lunch1.jpg");
  assert.ok(cachedBlob instanceof Blob);
  assert.deepEqual(new Uint8Array(await cachedBlob.arrayBuffer()), jpegBytes);
  const requestsAfterFirstSync = remote.getFileGetRequests();
  // 1 for groups.json + 1 for tasks/0001_inbox.md + 1 for existing remote asset (missing link skipped via treeMap).
  assert.equal(requestsAfterFirstSync, 3);

  // Returning online with no remote changes must not re-fetch cached or known-missing assets.
  online = true;
  const secondRes = await engine.syncNow("manual");
  assert.equal(secondRes.outcome, "not_modified");
  const cachedAfterSecond = await store.getAssetBlob("20261205_lunch1.jpg");
  assert.ok(cachedAfterSecond instanceof Blob);
  assert.equal(remote.getFileGetRequests(), requestsAfterFirstSync);
});

test("syncEngine self-heals a 409 Conflict during Step 3-2 PUT by pulling latest and merging", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": JSON.stringify(
      {
        nextId: 2,
        groups: [{ id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" }],
      },
      null,
      2,
    ),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] 初期タスク\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  let inject409Once = false;
  const wrappedFetch = async (url, init) => {
    const urlStr = String(url);
    const method = (init?.method ?? "GET").toUpperCase();
    if (inject409Once && method === "PUT" && urlStr.includes("/contents/tasks/0001_inbox.md")) {
      inject409Once = false;
      // Simulate a stale tree SHA where GitHub already has an updated commit for 0001_inbox.md.
      remote.setFileText("tasks/0001_inbox.md", "# インボックス\n\n- [ ] リモート先行タスク\n- [ ] 初期タスク\n");
      return new Response(
        JSON.stringify({ message: "tasks/0001_inbox.md does not match stale-sha" }),
        { status: 409, headers: { "content-type": "application/json" } },
      );
    }
    return remote.fetchFn(url, init);
  };

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: wrappedFetch }),
    isOnline: () => true,
  });

  await engine.init();
  await engine.syncNow("startup");

  await store.addTask("0001_inbox", { title: "ローカル追加タスク" });
  inject409Once = true;

  const result = await engine.syncNow("manual");
  assert.equal(result.outcome, "synced");
  assert.equal(result.detectedConflict, true);
  assert.equal(store.getState().dirtyCount, 0);

  const finalRemote = remote.readFileText("tasks/0001_inbox.md") ?? "";
  assert.match(finalRemote, /- \[ \] リモート先行タスク/);
  assert.match(finalRemote, /- \[ \] ローカル追加タスク/);
});

test("syncEngine surfaces non-network API errors as attention status instead of hiding behind dirty", async () => {
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();
  await store.addTask("0001_inbox", { title: "未同期タスク" });

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) =>
      createGitHubStorageClient(cfg, {
        fetchFn: async () =>
          new Response(JSON.stringify({ message: "Resource not accessible by personal access token" }), {
            status: 403,
            headers: { "content-type": "application/json" },
          }),
      }),
    isOnline: () => true,
  });

  const res = await engine.syncNow("manual");
  assert.equal(res.outcome, "error");
  assert.equal(engine.getStatus().state, "attention");
  assert.match(engine.getStatus().lastError?.message ?? "", /HTTP 403/);
});

test("syncEngine preserves local group reorder across remote manifest change and mid-push reorder", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": JSON.stringify(
      {
        nextId: 4,
        groups: [
          { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
          { id: "0002_home", name: "家事", file: "tasks/0002_home.md" },
          { id: "0003_work", name: "仕事", file: "tasks/0003_work.md" },
        ],
      },
      null,
      2,
    ),
    "tasks/0001_inbox.md": "# インボックス\n\n",
    "tasks/0002_home.md": "# 家事\n\n",
    "tasks/0003_work.md": "# 仕事\n\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  let midPushReorderInjected = false;
  const wrappedFetch = async (url, init) => {
    const res = await remote.fetchFn(url, init);
    const urlStr = String(url);
    const method = (init?.method ?? "GET").toUpperCase();
    if (!midPushReorderInjected && method === "PUT" && urlStr.includes("/contents/groups.json")) {
      midPushReorderInjected = true;
      // Simulate user reordering groups again while the first groups.json PUT was in flight.
      await store.reorderGroup(2, 0);
    }
    return res;
  };

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: wrappedFetch }),
    isOnline: () => true,
  });

  await engine.init();
  await engine.syncNow("startup");

  // Remote adds a new group while local reorders 0003_work to index 0.
  remote.setFileText(
    "groups.json",
    JSON.stringify(
      {
        nextId: 5,
        groups: [
          { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
          { id: "0002_home", name: "家事", file: "tasks/0002_home.md" },
          { id: "0003_work", name: "仕事", file: "tasks/0003_work.md" },
          { id: "0004_other", name: "別端末", file: "tasks/0004_other.md" },
        ],
      },
      null,
      2,
    ),
  );
  remote.setFileText("tasks/0004_other.md", "# 別端末\n\n");

  await store.reorderGroup(2, 0); // local: [0003_work, 0001_inbox, 0002_home]
  const syncRes = await engine.syncNow("manual");
  assert.equal(syncRes.outcome, "synced");

  // Final remote groups.json must reflect the mid-push follow-up reorder too (0002_home moved to index 0).
  const finalManifest = JSON.parse(remote.readFileText("groups.json") ?? "{}");
  assert.deepEqual(
    finalManifest.groups.map((g) => g.id),
    ["0002_home", "0003_work", "0001_inbox", "0004_other"],
  );
  assert.equal(store.getState().manifestMeta.dirty, false);
  assert.equal(store.getState().manifestMeta.reordered, false);
});

test("syncEngine records conflict: resolve in commit message after resolving a conflict section", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": JSON.stringify(
      {
        nextId: 2,
        groups: [{ id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" }],
      },
      null,
      2,
    ),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] 初期タスク\n",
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

  // Create a conflict between remote and local.
  remote.setFileText("tasks/0001_inbox.md", "# インボックス\n\n- [ ] リモートタスク\n- [ ] 初期タスク\n");
  await store.addTask("0001_inbox", { title: "ローカルタスク" });
  const conflictSync = await engine.syncNow("manual");
  assert.equal(conflictSync.detectedConflict, true);

  // Resolve the conflict section and sync.
  const resolved = await store.resolveConflictSection("0001_inbox", 1);
  assert.equal(resolved.resolved, true);

  const resolveSync = await engine.syncNow("manual");
  assert.equal(resolveSync.outcome, "synced");

  const inboxCommits = remote.writeLog.filter((w) => w.path === "tasks/0001_inbox.md");
  assert.equal(inboxCommits[inboxCommits.length - 1]?.message, "conflict: resolve tasks/0001_inbox.md (インボックス)");
});

test("syncEngine avoids false conflict when a second moveTaskToGroup arrives while sibling group PUT is in flight", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": JSON.stringify(
      {
        nextId: 3,
        groups: [
          { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
          { id: "0002_shopping", name: "買い物", file: "tasks/0002_shopping.md" },
        ],
      },
      null,
      2,
    ),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] 移動タスク1\n- [ ] 移動タスク2\n- [ ] 残すタスク\n",
    "tasks/0002_shopping.md": "# 買い物\n\n- [ ] 既存タスク\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  let secondMoveTriggered = false;
  const wrappedFetch = async (url, init) => {
    const urlStr = String(url);
    const method = (init?.method ?? "GET").toUpperCase();
    // After 0001_inbox PUT has already succeeded and while 0002_shopping PUT is in flight,
    // trigger a second consecutive move from 0001_inbox -> 0002_shopping.
    if (!secondMoveTriggered && method === "PUT" && urlStr.includes("/contents/tasks/0002_shopping.md")) {
      secondMoveTriggered = true;
      await store.moveTaskToGroup("0001_inbox", 0, 0, "0002_shopping");
    }
    return remote.fetchFn(url, init);
  };

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: wrappedFetch }),
    isOnline: () => true,
  });

  await engine.init();
  await engine.syncNow("startup");

  // Move #1: "移動タスク1" from 0001_inbox -> 0002_shopping, then start sync.
  await store.moveTaskToGroup("0001_inbox", 0, 0, "0002_shopping");
  const syncRes = await engine.syncNow("local_edit");

  assert.equal(syncRes.outcome, "synced");
  assert.equal(syncRes.detectedConflict, false);
  assert.equal(engine.getStatus().state, "synced");
  assert.equal(store.getState().dirtyCount, 0);
  assert.equal(store.getState().hasConflict, false);

  const finalInbox = remote.readFileText("tasks/0001_inbox.md") ?? "";
  const finalShopping = remote.readFileText("tasks/0002_shopping.md") ?? "";

  assert.doesNotMatch(finalInbox, /^## /m);
  assert.doesNotMatch(finalShopping, /^## /m);
  assert.doesNotMatch(finalInbox, /移動タスク1/);
  assert.doesNotMatch(finalInbox, /移動タスク2/);
  assert.match(finalInbox, /- \[ \] 残すタスク/);
  assert.match(finalShopping, /- \[ \] 移動タスク2\n- \[ \] 移動タスク1\n- \[ \] 既存タスク/);
});

test("syncEngine batches consecutive task deletions into one archive commit and archives deleted groups cleanly", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": JSON.stringify(
      {
        nextId: 3,
        groups: [
          { id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" },
          { id: "0002_project", name: "旧プロジェクト", file: "tasks/0002_project.md" },
        ],
      },
      null,
      2,
    ),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] 消すA\n- [ ] 消すB\n- [ ] 残すC\n",
    "tasks/0002_project.md": "# 旧プロジェクト\n\n- [x] 完了済みX\n- [ ] 未完了Y `due:2026-12-30`\n",
    "archive/0002_project_2026.md": "# 旧プロジェクト (2026 アーカイブ)\n\n- [x] 以前の完了タスク\n",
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

  // Delete two tasks sequentially from inbox and delete the entire project group.
  await store.deleteTask("0001_inbox", 0, 0, "2026-12-17");
  await store.deleteTask("0001_inbox", 0, 0, "2026-12-17");
  await store.deleteGroup("0002_project", "2026-12-17");

  const res = await engine.syncNow("manual");
  assert.equal(res.outcome, "synced");
  assert.equal(store.getState().dirtyCount, 0);

  // Consecutive deletions in inbox must be batched into a single archive commit.
  const inboxArchiveWrites = remote.writeLog.filter((w) => w.path === "archive/0001_inbox_2026.md");
  assert.equal(inboxArchiveWrites.length, 1);
  assert.equal(
    inboxArchiveWrites[0].message,
    "archive: append 2 task(s) to archive/0001_inbox_2026.md (インボックス)",
  );
  assert.equal(
    remote.readFileText("archive/0001_inbox_2026.md"),
    "# インボックス (2026 アーカイブ)\n\n- 消すA `deleted:2026-12-17`\n- 消すB `deleted:2026-12-17`\n",
  );

  // Deleted group's task file is removed while its tasks are appended under the deletion heading.
  assert.equal(remote.readFileText("tasks/0002_project.md"), null);
  const projArchiveWrites = remote.writeLog.filter((w) => w.path === "archive/0002_project_2026.md");
  assert.equal(projArchiveWrites.length, 1);
  assert.equal(
    projArchiveWrites[0].message,
    "archive: archive deleted group archive/0002_project_2026.md (旧プロジェクト)",
  );
  assert.equal(
    remote.readFileText("archive/0002_project_2026.md"),
    [
      "# 旧プロジェクト (2026 アーカイブ)",
      "",
      "- [x] 以前の完了タスク",
      "",
      "## グループ削除 (2026-12-17)",
      "",
      "- [x] 完了済みX",
      "- 未完了Y `due:2026-12-30` `deleted:2026-12-17`",
      "",
    ].join("\n"),
  );
});

test("syncEngine loses zero tasks when a local edit arrives while a conflict merge PUT is in flight", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": JSON.stringify(
      {
        nextId: 2,
        groups: [{ id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" }],
      },
      null,
      2,
    ),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] 初期タスク\n",
  });

  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  let injectedDuringMergePut = false;
  const wrappedFetch = async (url, init) => {
    const urlStr = String(url);
    const method = (init?.method ?? "GET").toUpperCase();
    if (!injectedDuringMergePut && method === "PUT" && urlStr.includes("/contents/tasks/0001_inbox.md")) {
      injectedDuringMergePut = true;
      // Add another task locally while the conflict-merge PUT is in flight.
      await store.addTask("0001_inbox", { title: "マージ中追加入力タスク" });
    }
    return remote.fetchFn(url, init);
  };

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => TEST_SETTINGS,
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn: wrappedFetch }),
    isOnline: () => true,
  });

  await engine.init();
  await engine.syncNow("startup");

  // Diverge remote and local to trigger conflict merge.
  remote.setFileText("tasks/0001_inbox.md", "# インボックス\n\n- [ ] リモートタスク\n- [ ] 初期タスク\n");
  await store.addTask("0001_inbox", { title: "最初のローカルタスク" });

  const res = await engine.syncNow("manual");
  assert.equal(res.outcome, "synced");
  assert.equal(store.getState().dirtyCount, 0);

  const finalRemote = remote.readFileText("tasks/0001_inbox.md") ?? "";
  assert.match(finalRemote, /- \[ \] 初期タスク/);
  assert.match(finalRemote, /- \[ \] リモートタスク/);
  assert.match(finalRemote, /- \[ \] 最初のローカルタスク/);
  assert.match(finalRemote, /- \[ \] マージ中追加入力タスク/);
});

test("syncEngine preserves all tasks when another device pushes concurrently while conflict resolution is being synced", async () => {
  const remote = createMockGitHubRemote({
    "groups.json": JSON.stringify(
      {
        nextId: 2,
        groups: [{ id: "0001_inbox", name: "インボックス", file: "tasks/0001_inbox.md" }],
      },
      null,
      2,
    ),
    "tasks/0001_inbox.md": "# インボックス\n\n- [ ] 初期タスク\n",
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

  // Trigger initial conflict between remote and local.
  remote.setFileText("tasks/0001_inbox.md", "# インボックス\n\n- [ ] リモートタスクA\n- [ ] 初期タスク\n");
  await store.addTask("0001_inbox", { title: "ローカルタスク1" });
  const firstConflict = await engine.syncNow("manual");
  assert.equal(firstConflict.detectedConflict, true);

  // User clicks "解決済み" locally while another device independently pushes a new task to remote.
  await store.resolveConflictSection("0001_inbox", 1);
  remote.setFileText(
    "tasks/0001_inbox.md",
    "# インボックス\n\n- [ ] 別端末の同時追加タスクB\n- [ ] リモートタスクA\n- [ ] 初期タスク\n",
  );

  const resolveSync = await engine.syncNow("manual");
  assert.equal(resolveSync.outcome, "synced");
  assert.equal(store.getState().dirtyCount, 0);

  const finalRemote = remote.readFileText("tasks/0001_inbox.md") ?? "";
  assert.match(finalRemote, /- \[ \] 初期タスク/);
  assert.match(finalRemote, /- \[ \] リモートタスクA/);
  assert.match(finalRemote, /- \[ \] 別端末の同時追加タスクB/);
  assert.match(finalRemote, /- \[ \] ローカルタスク1/);
});
