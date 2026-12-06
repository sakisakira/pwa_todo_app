// Unit tests for GitHub settings, PAT expiry banner logic, GitHub API client, and repository bootstrap.

import assert from "node:assert/strict";
import test from "node:test";

import { createMemoryStorageAdapter } from "../html/js/storage/db.js";
import {
  clearGitHubSettings,
  getPatExpiryNotice,
  isGitHubConfigured,
  loadGitHubSettings,
  saveGitHubSettings,
  validateGitHubSettings,
} from "../html/js/storage/settings.js";
import { createTodoStore } from "../html/js/storage/todoStore.js";
import { initializeRemoteRepository, inspectRepositoryState } from "../html/js/sync/bootstrap.js";
import {
  base64ToBytes,
  base64ToUtf8,
  bytesToBase64,
  createGitHubStorageClient,
  RemoteStorageError,
  utf8ToBase64,
} from "../html/js/sync/githubClient.js";

/**
 * Create a minimal localStorage-compatible mock object.
 */
function createMockLocalStorage() {
  const map = new Map();
  return /** @type {Storage} */ ({
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  });
}

/**
 * Helper to create a Response object for mocked fetch calls.
 */
function jsonResponse(status, body, headers = {}) {
  const initHeaders = { "content-type": "application/json", ...headers };
  if (status === 304) {
    return new Response(null, { status, headers });
  }
  return new Response(JSON.stringify(body), { status, headers: initHeaders });
}

test("GitHub settings save, load, validate, and clear cleanly in localStorage", () => {
  const storage = createMockLocalStorage();

  const initial = loadGitHubSettings(storage);
  assert.equal(isGitHubConfigured(initial), false);
  assert.equal(initial.branch, "main");

  const badOwner = validateGitHubSettings({
    owner: "user/invalid",
    repo: "my-todo-data",
    branch: "main",
    pat: "github_pat_123",
  });
  assert.equal(badOwner.ok, false);

  const badRepoDots = validateGitHubSettings({
    owner: "example-user",
    repo: "..",
    branch: "main",
    pat: "github_pat_123",
  });
  assert.equal(badRepoDots.ok, false);

  const badPatNonAscii = validateGitHubSettings({
    owner: "example-user",
    repo: "my-todo-data",
    branch: "main",
    pat: "github_pat_全角\n混入",
  });
  assert.equal(badPatNonAscii.ok, false);

  const badDate = validateGitHubSettings({
    owner: "example-user",
    repo: "my-todo-data",
    branch: "main",
    pat: "github_pat_123",
    patExpiresAt: "2026-02-30",
  });
  assert.equal(badDate.ok, false);

  const valid = validateGitHubSettings({
    owner: " example-user ",
    repo: " my-todo-data ",
    branch: " main ",
    pat: " github_pat_secret ",
    patExpiresAt: "2026-12-05",
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    saveGitHubSettings(valid.settings, storage);
    const loaded = loadGitHubSettings(storage);
    assert.deepEqual(loaded, {
      owner: "example-user",
      repo: "my-todo-data",
      branch: "main",
      pat: "github_pat_secret",
      patExpiresAt: "2026-12-05",
    });
    assert.equal(isGitHubConfigured(loaded), true);
  }

  clearGitHubSettings(storage);
  assert.equal(isGitHubConfigured(loadGitHubSettings(storage)), false);
});

test("getPatExpiryNotice triggers 7-day warning and expired error accurately", () => {
  const today = "2026-11-28";

  assert.equal(getPatExpiryNotice("", today), null);
  assert.equal(getPatExpiryNotice("2026-12-06", today), null); // 8 days left

  const sevenDays = getPatExpiryNotice("2026-12-05", today);
  assert.equal(sevenDays?.level, "warning");
  assert.equal(sevenDays?.daysRemaining, 7);
  assert.match(sevenDays?.message ?? "", /残り 7 日/);

  const oneDay = getPatExpiryNotice("2026-11-29", today);
  assert.equal(oneDay?.level, "warning");
  assert.equal(oneDay?.daysRemaining, 1);

  const todayExpiry = getPatExpiryNotice("2026-11-28", today);
  assert.equal(todayExpiry?.level, "error");
  assert.equal(todayExpiry?.daysRemaining, 0);

  const pastExpiry = getPatExpiryNotice("2026-11-20", today);
  assert.equal(pastExpiry?.level, "error");
  assert.equal(pastExpiry?.daysRemaining, -8);
});

test("Base64 helpers round-trip UTF-8 Japanese/emoji text and binary payloads", () => {
  const sampleText = "# 買い物リスト 🛒\n\n- [ ] 牛乳を買う `due:2026-11-30`\n";
  const encodedText = utf8ToBase64(sampleText);
  assert.equal(base64ToUtf8(`${encodedText.slice(0, 10)}\n${encodedText.slice(10)}`), sampleText);

  const sampleBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const encodedBytes = bytesToBase64(sampleBytes);
  assert.deepEqual(base64ToBytes(encodedBytes), sampleBytes);
});

test("GitHub client handles 200, 304 ETag, 401 unauthorized, and 409 empty repository responses", async () => {
  /** @type {Array<{ url: string, headers: Record<string, string> }>} */
  const calls = [];

  const mockFetch = async (url, init) => {
    const headers = /** @type {Record<string, string>} */ (init?.headers ?? {});
    calls.push({ url: String(url), headers });

    if (String(url).includes("/git/trees/main")) {
      if (headers["If-None-Match"] === 'W/"etag-1"') {
        return jsonResponse(304, null, { etag: 'W/"etag-1"' });
      }
      return jsonResponse(
        200,
        { sha: "tree-sha", tree: [{ path: "groups.json", sha: "g-sha", type: "blob", size: 42 }] },
        { etag: 'W/"etag-1"' },
      );
    }

    if (String(url).includes("/contents/tasks/missing.md")) {
      return jsonResponse(404, { message: "Not Found" });
    }

    return jsonResponse(401, { message: "Bad credentials" });
  };

  const client = createGitHubStorageClient(
    { owner: "example-user", repo: "todo-data", branch: "main", pat: "pat-token" },
    { fetchFn: mockFetch },
  );

  const treeOk = await client.getTree();
  assert.equal(treeOk.status, "ok");
  assert.equal(treeOk.etag, 'W/"etag-1"');
  assert.equal(treeOk.entries.length, 1);

  const tree304 = await client.getTree('W/"etag-1"');
  assert.equal(tree304.status, "not_modified");
  assert.equal(calls[1].headers["If-None-Match"], 'W/"etag-1"');
  assert.equal(calls[1].headers.Authorization, "Bearer pat-token");

  const missingFile = await client.getFileText("tasks/missing.md");
  assert.equal(missingFile, null);

  await assert.rejects(
    () => client.checkRepository(),
    (error) => error instanceof RemoteStorageError && error.code === "unauthorized" && error.status === 401,
  );
});

test("inspectRepositoryState detects empty repositories, README-only repositories, and initialized ones", async () => {
  const makeClient = (treeResponse) =>
    createGitHubStorageClient(
      { owner: "example-user", repo: "todo-data", branch: "main", pat: "pat" },
      {
        fetchFn: async (url) => {
          if (String(url).endsWith("/repos/example-user/todo-data")) {
            return jsonResponse(200, { full_name: "example-user/todo-data", private: true, default_branch: "main" });
          }
          return treeResponse;
        },
      },
    );

  const emptyResult = await inspectRepositoryState(
    makeClient(jsonResponse(409, { message: "Git Repository is empty." })),
  );
  assert.equal(emptyResult.state, "uninitialized");
  assert.equal(emptyResult.reason, "empty_repository");

  const readmeOnlyResult = await inspectRepositoryState(
    makeClient(
      jsonResponse(200, {
        sha: "t1",
        tree: [{ path: "README.md", sha: "r1", type: "blob", size: 10 }],
      }),
    ),
  );
  assert.equal(readmeOnlyResult.state, "uninitialized");
  assert.equal(readmeOnlyResult.reason, "missing_groups_json");

  const initializedResult = await inspectRepositoryState(
    makeClient(
      jsonResponse(200, {
        sha: "t2",
        tree: [{ path: "groups.json", sha: "g1", type: "blob", size: 80 }],
      }),
    ),
  );
  assert.equal(initializedResult.state, "initialized");
});

test("initializeRemoteRepository creates tasks/0001_inbox.md then groups.json sequentially with spec commit messages", async () => {
  let inFlight = 0;
  let maxConcurrent = 0;
  /** @type {Array<{ path: string, message: string, content: string }>} */
  const writes = [];

  const mockFetch = async (url, init) => {
    inFlight += 1;
    maxConcurrent = Math.max(maxConcurrent, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));

    const body = JSON.parse(String(init?.body ?? "{}"));
    const pathMatch = /\/contents\/(.+)$/.exec(String(url));
    const decodedPath = pathMatch ? decodeURIComponent(pathMatch[1]) : "";
    writes.push({
      path: decodedPath,
      message: body.message,
      content: base64ToUtf8(body.content),
    });

    inFlight -= 1;
    return jsonResponse(201, {
      content: {
        path: decodedPath,
        sha: decodedPath === "groups.json" ? "sha-groups" : "sha-inbox",
      },
    });
  };

  const client = createGitHubStorageClient(
    { owner: "example-user", repo: "todo-data", branch: "main", pat: "pat" },
    { fetchFn: mockFetch },
  );

  const result = await initializeRemoteRepository(client);

  // Must strictly execute sequentially (never concurrent).
  assert.equal(maxConcurrent, 1);
  assert.equal(writes.length, 2);
  assert.equal(writes[0].path, "tasks/0001_inbox.md");
  assert.equal(writes[0].message, "init: create tasks/0001_inbox.md (インボックス)");
  assert.equal(writes[0].content, "# インボックス\n\n");

  assert.equal(writes[1].path, "groups.json");
  assert.equal(writes[1].message, "init: create groups.json");
  assert.match(writes[1].content, /"id": "0001_inbox"/);
  assert.ok(writes[1].content.endsWith("\n"));

  assert.equal(result.inboxSha, "sha-inbox");
  assert.equal(result.groupsSha, "sha-groups");

  // Apply to a clean local store -> SHAs stored and dirty remains false.
  const cleanStorage = createMemoryStorageAdapter();
  const cleanStore = createTodoStore(cleanStorage);
  await cleanStore.init();
  await cleanStore.applyBootstrappedRepository(result);

  const cleanState = cleanStore.getState();
  assert.equal(cleanState.groups[0].sha, "sha-inbox");
  assert.equal(cleanState.groups[0].dirty, false);
  assert.equal(cleanState.manifestMeta.sha, "sha-groups");
  assert.equal(cleanState.dirtyCount, 0);

  // Apply to a store that already has local tasks -> preserves tasks while attaching SHAs.
  const dirtyStorage = createMemoryStorageAdapter();
  const dirtyStore = createTodoStore(dirtyStorage);
  await dirtyStore.init();
  await dirtyStore.addTask("0001_inbox", { title: "接続前に書いたタスク" });
  await dirtyStore.applyBootstrappedRepository(result);

  const dirtyState = dirtyStore.getState();
  assert.equal(dirtyState.groups[0].sha, "sha-inbox");
  assert.equal(dirtyState.groups[0].dirty, true);
  assert.equal(dirtyState.manifestMeta.sha, "sha-groups");
  assert.equal(dirtyState.selectedDocument?.sections[0].tasks[0].title, "接続前に書いたタスク");
});
