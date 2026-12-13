// Phase 10 comprehensive tests: Service Worker precache coverage & routing, PWA icons/manifest,
// static security checks across app source files, and offline-to-online E2E sync scenario.

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { createInitialGroupsData, serializeGroupsJson } from "../html/js/domain/groups.js";
import { APP_VERSION } from "../html/js/main.js";
import { createMemoryStorageAdapter } from "../html/js/storage/db.js";
import { createTodoStore } from "../html/js/storage/todoStore.js";
import { bytesToBase64, createGitHubStorageClient } from "../html/js/sync/githubClient.js";
import { createSyncEngine } from "../html/js/sync/syncEngine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlDir = path.resolve(__dirname, "../html");

/**
 * Recursively collect relative forward-slash file paths under a directory.
 * @param {string} rootDir
 * @param {string} [prefix=""]
 * @returns {Promise<string[]>}
 */
async function collectFiles(rootDir, prefix = "") {
  const entries = await readdir(rootDir, { withFileTypes: true });
  /** @type {string[]} */
  const results = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(full, rel)));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results.sort();
}

/**
 * Execute html/sw.js inside an isolated mock ServiceWorkerGlobalScope for deterministic testing.
 */
async function loadServiceWorkerHarness(scope = "https://example.github.io/todo/") {
  const swSource = await readFile(path.join(htmlDir, "sw.js"), "utf8");
  const origin = new URL(scope).origin;

  /** @type {Map<string, Array<(event: any) => void>>} */
  const listeners = new Map();
  /** @type {Map<string, Map<string, Response>>} */
  const cacheBuckets = new Map();
  /** @type {string[]} */
  let addedAssets = [];
  let skipWaitingCalled = false;
  let clientsClaimed = false;

  const ensureBucket = (name) => {
    if (!cacheBuckets.has(name)) {
      cacheBuckets.set(name, new Map());
    }
    return cacheBuckets.get(name);
  };

  const makeCacheApi = (name) => {
    const bucket = ensureBucket(name);
    return {
      async addAll(urls) {
        addedAssets = [...urls];
        for (const u of urls) {
          const resolved = new URL(u, scope).href;
          bucket.set(
            resolved,
            new Response(`cached:${u}`, {
              status: 200,
              headers: { "content-type": "text/plain" },
            }),
          );
        }
      },
      async match(req) {
        const key = typeof req === "string" ? new URL(req, scope).href : new URL(req.url, scope).href;
        return bucket.get(key) ?? undefined;
      },
      async put(req, res) {
        const key = typeof req === "string" ? new URL(req, scope).href : new URL(req.url, scope).href;
        bucket.set(key, res);
      },
    };
  };

  const cachesApi = {
    async open(name) {
      return makeCacheApi(name);
    },
    async keys() {
      return [...cacheBuckets.keys()];
    },
    async delete(name) {
      return cacheBuckets.delete(name);
    },
  };

  const selfObj = {
    location: new URL(`${scope}sw.js`),
    registration: { scope },
    clients: {
      async claim() {
        clientsClaimed = true;
      },
    },
    skipWaiting() {
      skipWaitingCalled = true;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(fn);
    },
  };

  const context = vm.createContext({
    self: selfObj,
    caches: cachesApi,
    URL,
    Response,
    fetch: async () => new Response("network-fallback", { status: 200 }),
  });

  vm.runInContext(swSource, context, { filename: "html/sw.js" });

  return {
    swSource,
    cacheBuckets,
    getAddedAssets: () => addedAssets,
    wasSkipWaitingCalled: () => skipWaitingCalled,
    wasClientsClaimed: () => clientsClaimed,
    async dispatchInstall() {
      const promises = [];
      for (const fn of listeners.get("install") ?? []) {
        fn({ waitUntil: (p) => promises.push(p) });
      }
      await Promise.all(promises);
    },
    async dispatchActivate() {
      const promises = [];
      for (const fn of listeners.get("activate") ?? []) {
        fn({ waitUntil: (p) => promises.push(p) });
      }
      await Promise.all(promises);
    },
    dispatchMessage(data) {
      for (const fn of listeners.get("message") ?? []) {
        fn({ data });
      }
    },
    async dispatchFetch(request) {
      let responded = false;
      let responsePromise = null;
      for (const fn of listeners.get("fetch") ?? []) {
        fn({
          request,
          respondWith(p) {
            responded = true;
            responsePromise = Promise.resolve(p);
          },
        });
      }
      return {
        responded,
        response: responsePromise ? await responsePromise : null,
      };
    },
  };
}

test("Service Worker precache covers every runtime asset under html/ and matches APP_VERSION", async () => {
  const harness = await loadServiceWorkerHarness();
  const versionMatch = /const CACHE_VERSION = "([^"]+)";/.exec(harness.swSource);
  assert.ok(versionMatch, "sw.js must define CACHE_VERSION");
  assert.equal(versionMatch[1], APP_VERSION);

  await harness.dispatchInstall();
  const precached = new Set(harness.getAddedAssets());

  const allFiles = await collectFiles(htmlDir);
  const runtimeFiles = allFiles.filter((rel) => {
    if (rel === "sw.js") {
      return false;
    }
    return /\.(?:html|css|js|webmanifest|svg|png)$/i.test(rel);
  });

  for (const rel of runtimeFiles) {
    assert.ok(
      precached.has(`./${rel}`),
      `Missing runtime asset in sw.js PRECACHE_ASSETS: ./${rel}`,
    );
  }
  assert.ok(precached.has("./"), "PRECACHE_ASSETS should include ./ root entry");
});

test("Service Worker cleans old caches, handles SKIP_WAITING, and strictly bypasses GitHub API and out-of-scope URLs", async () => {
  const scope = "https://example.github.io/todo/";
  const harness = await loadServiceWorkerHarness(scope);

  // Seed an old app cache and an unrelated cache.
  harness.cacheBuckets.set("pwa-todo-app-v0.9.0", new Map());
  harness.cacheBuckets.set("unrelated-other-app-v1", new Map());

  await harness.dispatchInstall();
  await harness.dispatchActivate();

  assert.equal(harness.cacheBuckets.has(`pwa-todo-app-v${APP_VERSION}`), true);
  assert.equal(harness.cacheBuckets.has("pwa-todo-app-v0.9.0"), false);
  assert.equal(harness.cacheBuckets.has("unrelated-other-app-v1"), true);
  assert.equal(harness.wasClientsClaimed(), true);

  harness.dispatchMessage({ type: "SKIP_WAITING" });
  assert.equal(harness.wasSkipWaitingCalled(), true);

  // Cross-origin GitHub API request must NOT be intercepted.
  const githubApiFetch = await harness.dispatchFetch({
    url: "https://api.github.com/repos/example-user/todo-data/contents/groups.json",
    method: "GET",
    mode: "cors",
  });
  assert.equal(githubApiFetch.responded, false);

  // Non-GET write request must NOT be intercepted.
  const putFetch = await harness.dispatchFetch({
    url: `${scope}index.html`,
    method: "PUT",
    mode: "cors",
  });
  assert.equal(putFetch.responded, false);

  // Same-origin request outside this PWA's subdirectory scope must NOT be intercepted.
  const outOfScopeFetch = await harness.dispatchFetch({
    url: "https://example.github.io/other-blog/index.html",
    method: "GET",
    mode: "navigate",
  });
  assert.equal(outOfScopeFetch.responded, false);

  // In-scope static JS asset is served from cache offline.
  const inScopeAsset = await harness.dispatchFetch({
    url: `${scope}js/main.js`,
    method: "GET",
    mode: "cors",
  });
  assert.equal(inScopeAsset.responded, true);
  assert.equal(await inScopeAsset.response?.text(), "cached:./js/main.js");

  // In-scope navigation falls back to cached ./index.html offline.
  const navFetch = await harness.dispatchFetch({
    url: scope,
    method: "GET",
    mode: "navigate",
  });
  assert.equal(navFetch.responded, true);
  assert.equal(await navFetch.response?.text(), "cached:./index.html");
});

test("PWA PNG icons have valid PNG headers and exact dimensions, and manifest/index reference existing files", async () => {
  const expectedIcons = [
    { file: "icons/icon-180.png", size: 180 },
    { file: "icons/icon-192.png", size: 192 },
    { file: "icons/icon-512.png", size: 512 },
  ];

  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const { file, size } of expectedIcons) {
    const buf = await readFile(path.join(htmlDir, file));
    assert.ok(buf.subarray(0, 8).equals(pngSig), `${file} must have valid PNG signature`);
    assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR");
    assert.equal(buf.readUInt32BE(16), size, `${file} width mismatch`);
    assert.equal(buf.readUInt32BE(20), size, `${file} height mismatch`);
  }

  const manifest = JSON.parse(await readFile(path.join(htmlDir, "manifest.webmanifest"), "utf8"));
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith("./"), `Manifest icon src must be relative: ${icon.src}`);
    const statBuf = await readFile(path.join(htmlDir, icon.src.slice(2)));
    assert.ok(statBuf.byteLength > 0);
  }

  const html = await readFile(path.join(htmlDir, "index.html"), "utf8");
  assert.match(html, /rel="apple-touch-icon"[^>]*href="\.\/icons\/icon-180\.png"/);
});

test("app-authored JS modules avoid innerHTML, eval, and Function constructor", async () => {
  const allFiles = await collectFiles(path.join(htmlDir, "js"));
  const appJsFiles = allFiles.filter((rel) => rel.endsWith(".js") && !rel.startsWith("vendor/"));

  for (const rel of appJsFiles) {
    const content = await readFile(path.join(htmlDir, "js", rel), "utf8");
    assert.doesNotMatch(content, /\.innerHTML\b/, `Disallowed innerHTML in html/js/${rel}`);
    assert.doesNotMatch(content, /\.outerHTML\b/, `Disallowed outerHTML in html/js/${rel}`);
    assert.doesNotMatch(content, /\bdocument\.write\s*\(/, `Disallowed document.write in html/js/${rel}`);
    assert.doesNotMatch(content, /\beval\s*\(/, `Disallowed eval() in html/js/${rel}`);
    assert.doesNotMatch(content, /\bnew\s+Function\s*\(/, `Disallowed new Function in html/js/${rel}`);
  }
});

test("end-to-end offline workflow (add, recurring split, image attach, archive) syncs cleanly on reconnect", async () => {
  /** @type {Map<string, { sha: string, bytes: Uint8Array }>} */
  const remoteFiles = new Map();
  let shaSeq = 0;
  let treeVer = 1;
  const nextSha = () => `e2e-sha-${++shaSeq}`;

  const setRemote = (repoPath, val) => {
    const bytes = val instanceof Uint8Array ? val : new TextEncoder().encode(String(val));
    remoteFiles.set(repoPath, { sha: nextSha(), bytes });
    treeVer += 1;
  };
  const readRemote = (repoPath) => {
    const entry = remoteFiles.get(repoPath);
    return entry ? new TextDecoder().decode(entry.bytes) : null;
  };

  setRemote("groups.json", serializeGroupsJson(createInitialGroupsData()));
  setRemote("tasks/0001_inbox.md", "# インボックス\n\n");

  const fetchFn = async (url, init = {}) => {
    const urlStr = String(url);
    const method = init.method ?? "GET";
    if (urlStr.includes("/git/trees/")) {
      const tree = [...remoteFiles.entries()].map(([p, e]) => ({
        path: p,
        sha: e.sha,
        type: "blob",
        size: e.bytes.byteLength,
      }));
      return new Response(JSON.stringify({ sha: `t-${treeVer}`, tree }), {
        status: 200,
        headers: { "content-type": "application/json", etag: `W/"t-${treeVer}"` },
      });
    }
    const m = /\/contents\/([^?]+)/.exec(urlStr);
    if (m) {
      const repoPath = m[1]
        .split("/")
        .map((s) => decodeURIComponent(s))
        .join("/");
      if (method === "GET") {
        const found = remoteFiles.get(repoPath);
        if (!found) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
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
        setRemote(repoPath, bytes);
        return new Response(
          JSON.stringify({ content: { path: repoPath, sha: remoteFiles.get(repoPath).sha } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
    }
    return new Response("Not Found", { status: 404 });
  };

  let online = true;
  const storage = createMemoryStorageAdapter();
  const store = createTodoStore(storage);
  await store.init();

  const engine = createSyncEngine({
    storage,
    store,
    getSettings: () => ({
      owner: "example-user",
      repo: "todo-data",
      branch: "main",
      pat: "github_pat_e2e",
      patExpiresAt: "2027-01-01",
    }),
    createClient: (cfg) => createGitHubStorageClient(cfg, { fetchFn }),
    isOnline: () => online,
  });

  await engine.init();
  await engine.syncNow("startup");
  assert.equal(engine.getStatus().state, "synced");

  // Go offline and perform full daily ToDo operations locally.
  online = false;
  await store.addTask("0001_inbox", {
    title: "家賃振込",
    due: "2026-11-29",
    repeat: "monthly",
  });
  await store.attachTaskImage("0001_inbox", 0, 0, {
    filename: "20261129_e2e001.jpg",
    blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" }),
    alt: "領収書",
  });
  const splitRes = await store.toggleTask("0001_inbox", 0, 0, "2026-11-29");
  assert.equal(splitRes.split, true);
  assert.equal(splitRes.nextDue, "2026-12-29");

  // Archive the completed instance while offline; next instance still references the image.
  const archRes = await store.archiveCompletedTasks("0001_inbox", 2026);
  assert.equal(archRes.archivedCount, 1);
  assert.equal(engine.getStatus().state, "offline");
  assert.ok(store.getState().dirtyCount >= 3);

  // Reconnect online and sync everything sequentially.
  online = true;
  const syncRes = await engine.syncNow("online");
  assert.equal(syncRes.outcome, "synced");
  assert.equal(engine.getStatus().state, "synced");
  assert.equal(store.getState().dirtyCount, 0);

  // Verify asset uploaded, active task has next due + image, and archive received completed task.
  assert.ok(remoteFiles.has("assets/20261129_e2e001.jpg"));
  assert.match(readRemote("tasks/0001_inbox.md") ?? "", /家賃振込 `due:2026-12-29` `repeat:monthly`/);
  assert.match(readRemote("tasks/0001_inbox.md") ?? "", /20261129_e2e001\.jpg/);
  assert.match(readRemote("archive/0001_inbox_2026.md") ?? "", /- \[x\] 家賃振込 `due:2026-11-29`/);
  // Image is still referenced by next month's task, so local cache must NOT be GC'd.
  assert.ok((await store.getAssetBlob("20261129_e2e001.jpg")) !== null);
});

test("main.js registers Service Worker even when document.readyState is already complete", async () => {
  const mainSource = await readFile(path.join(htmlDir, "js", "main.js"), "utf8");
  assert.match(mainSource, /document\.readyState\s*===\s*"complete"/);
  assert.doesNotMatch(mainSource, /window\.addEventListener\("pagehide",\s*\(\)\s*=>\s*\{[\s\S]*?syncScheduler\.stop\(\)/);
});

test("Service Worker handles navigation to scope URL without trailing slash from cache", async () => {
  const harness = await loadServiceWorkerHarness("https://example.github.io/todo/");
  await harness.dispatchInstall();
  await harness.dispatchActivate();

  const noSlashNav = await harness.dispatchFetch({
    url: "https://example.github.io/todo",
    method: "GET",
    mode: "navigate",
  });
  assert.equal(noSlashNav.responded, true);
  assert.equal(noSlashNav.response?.status, 200);
});
