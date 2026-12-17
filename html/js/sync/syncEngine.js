// Local-First bidirectional GitHub synchronization engine with mutex, ETag/304,
// strict sequential Push, on-demand asset caching, and 5-state status computation.

import { buildArchiveFilePath, buildTaskFilePath, parseGroupsJson, serializeGroupsJson } from "../domain/groups.js";
import { extractReferencedAssets, parseTaskDocument } from "../domain/markdown.js";
import { mergeConflictedMarkdown, mergeGroupsManifest } from "../domain/merge.js";
import { formatLocalDateTime } from "../domain/recurrence.js";
import { META_KEYS } from "../storage/db.js";
import { isGitHubConfigured } from "../storage/settings.js";
import { createGitHubStorageClient, RemoteStorageError } from "./githubClient.js";

/**
 * Determine whether any group's Markdown currently contains a `## ` conflict section.
 * @param {Array<{ markdown: string }>} groups
 * @returns {boolean}
 */
export function hasAnyConflictInGroups(groups) {
  for (const group of groups) {
    const doc = parseTaskDocument(group.markdown);
    if (doc.sections.some((section) => section.type === "conflict")) {
      return true;
    }
  }
  return false;
}

/**
 * Compute the 5-state sync badge representation (spec 6.4).
 * Priority: syncing -> attention -> offline -> dirty -> synced.
 * @param {{
 *   isSyncing: boolean,
 *   isOnline: boolean,
 *   isConfigured: boolean,
 *   dirtyCount: number,
 *   hasConflict: boolean,
 *   lastSyncedAt: string | null,
 *   lastError: { kind: string, message: string } | null
 * }} info
 * @returns {{ state: "syncing" | "attention" | "offline" | "dirty" | "synced", label: string }}
 */
export function computeSyncStatus(info) {
  if (info.isSyncing) {
    return { state: "syncing", label: "🔄 同期中..." };
  }

  const isAttentionError =
    Boolean(info.lastError) && info.lastError.kind !== "network";

  if (isAttentionError || info.hasConflict) {
    return { state: "attention", label: "🔴 要対応" };
  }

  if (!info.isOnline || !info.isConfigured || info.lastError?.kind === "network") {
    return { state: "offline", label: "⚫ オフライン" };
  }

  if (info.dirtyCount > 0) {
    return { state: "dirty", label: `🟡 未同期 (${info.dirtyCount})` };
  }

  return { state: "synced", label: "🟢 同期済み" };
}

/**
 * Create the GitHub sync engine.
 * @param {{
 *   storage: ReturnType<import("../storage/db.js").createMemoryStorageAdapter>,
 *   store: ReturnType<import("../storage/todoStore.js").createTodoStore>,
 *   getSettings: () => { owner: string, repo: string, branch: string, pat: string, patExpiresAt?: string },
 *   createClient?: (settings: { owner: string, repo: string, branch: string, pat: string }) => ReturnType<typeof createGitHubStorageClient>,
 *   isOnline?: () => boolean,
 *   nowDate?: () => Date,
 *   onStatusChange?: (snapshot: ReturnType<typeof buildStatusSnapshot>) => void,
 *   onGroupsRenumbered?: (renumbered: Array<{ oldId: string, newId: string, oldFile: string, newFile: string }>) => void
 * }} deps
 */
export function createSyncEngine(deps) {
  const {
    storage,
    store,
    getSettings,
    createClient = (settings) => createGitHubStorageClient(settings),
    isOnline = () => (typeof navigator !== "undefined" ? navigator.onLine !== false : true),
    nowDate = () => new Date(),
    onStatusChange,
    onGroupsRenumbered,
  } = deps;

  let isSyncing = false;
  let resyncRequested = false;
  let lastSyncedAt = /** @type {string | null} */ (null);
  let lastTreeETag = /** @type {string | null} */ (null);
  let lastError =
    /** @type {{ kind: string, message: string, parseKind?: string, detail?: string, detectedAt?: string } | null} */ (
      null
    );
  let lastSyncFinishedMs = 0;

  /** @type {Map<string, Promise<Blob | null>>} */
  const inFlightAssets = new Map();
  /** @type {Set<string>} */
  const knownMissingRemoteAssets = new Set();
  /** @type {Promise<unknown> | null} */
  let activeSyncPromise = null;

  function buildStatusSnapshot() {
    const storeState = store.getState();
    const settings = getSettings();
    const configured = isGitHubConfigured(settings);
    const online = isOnline();
    const hasConflict = storeState.hasConflict ?? hasAnyConflictInGroups(storeState.groups);
    const badge = computeSyncStatus({
      isSyncing,
      isOnline: online,
      isConfigured: configured,
      dirtyCount: storeState.dirtyCount,
      hasConflict,
      lastSyncedAt,
      lastError,
    });

    return {
      ...badge,
      isSyncing,
      isOnline: online,
      isConfigured: configured,
      dirtyCount: storeState.dirtyCount,
      hasConflict,
      lastSyncedAt,
      lastTreeETag,
      lastError,
      lastSyncFinishedMs,
    };
  }

  function emitStatus() {
    onStatusChange?.(buildStatusSnapshot());
  }

  async function loadPersistedSyncState() {
    const saved = await storage.getMeta(META_KEYS.SYNC_STATE);
    if (saved && typeof saved === "object") {
      lastSyncedAt = typeof saved.lastSyncedAt === "string" ? saved.lastSyncedAt : null;
      lastTreeETag = typeof saved.lastTreeETag === "string" ? saved.lastTreeETag : null;
      lastError = saved.lastError ?? null;
    }
    emitStatus();
    return buildStatusSnapshot();
  }

  async function saveSyncState() {
    await storage.putMeta(META_KEYS.SYNC_STATE, {
      lastSyncedAt,
      lastTreeETag,
      lastError,
    });
  }

  /**
   * Check whether there are any unpushed local changes across all stores.
   */
  async function hasLocalPendingChanges() {
    const localGroups = await storage.getAllGroups();
    const manifestMeta = (await storage.getMeta(META_KEYS.MANIFEST)) ?? { dirty: false };
    const allAssets = await storage.getAllAssets();
    const archiveQueue = await storage.getAllArchiveQueue();

    return (
      localGroups.some((g) => g.dirty || g.isNew) ||
      Boolean(manifestMeta.dirty) ||
      allAssets.some((a) => a.uploaded !== true) ||
      archiveQueue.length > 0
    );
  }

  /**
   * Execute a single full Pull/Push synchronization cycle.
   */
  async function executeSyncCycle() {
    const settings = getSettings();
    if (!isGitHubConfigured(settings)) {
      return { outcome: "skipped", reason: "unconfigured" };
    }
    if (!isOnline()) {
      emitStatus();
      return { outcome: "skipped", reason: "offline" };
    }

    const client = createClient(settings);
    const localPending = await hasLocalPendingChanges();

    // Step 1: Fetch recursive Git tree with If-None-Match (ETag) optimization.
    // Skip cached ETag when local pending changes or unresolved errors need a fresh tree.
    const tree = await client.getTree(localPending || lastError ? null : lastTreeETag);
    if (tree.status === "not_modified") {
      lastError = null;
      await precacheActiveAssets(null);
      lastSyncedAt = nowDate().toISOString();
      await saveSyncState();
      return { outcome: "not_modified", pushed: false, renumbered: [] };
    }

    if (tree.status === "empty_or_missing_branch") {
      lastError = {
        kind: "uninitialized",
        message:
          "リポジトリまたはブランチが見つからないか、未初期化です。設定画面でリポジトリ名・ブランチ名・PAT 権限を確認してください。",
      };
      await saveSyncState();
      return { outcome: "uninitialized", pushed: false };
    }

    // Remote tree changed or was fetched fresh: re-evaluate missing remote assets against it.
    knownMissingRemoteAssets.clear();

    /** @type {Map<string, string>} */
    const treeMap = new Map();
    for (const entry of tree.entries) {
      if (entry.type === "blob") {
        treeMap.set(entry.path, entry.sha);
      }
    }

    const remoteGroupsSha = treeMap.get("groups.json") ?? null;
    if (!remoteGroupsSha) {
      lastError = {
        kind: "uninitialized",
        message: "リポジトリに groups.json が見つかりません。設定画面から初期セットアップを実行してください。",
      };
      await saveSyncState();
      return { outcome: "uninitialized", pushed: false };
    }

    // Load current persisted local state.
    let localGroups = await storage.getAllGroups();
    let manifestMeta = (await storage.getMeta(META_KEYS.MANIFEST)) ?? {
      nextId: localGroups.length + 1,
      sha: null,
      dirty: false,
      reordered: false,
      deletedGroupIds: [],
    };
    const deletedGroupIds = Array.isArray(manifestMeta.deletedGroupIds)
      ? [...manifestMeta.deletedGroupIds]
      : [];

    // Step 2: Pull & validate groups.json (halt safely on syntax/schema errors per spec 7.3).
    let remoteGroupsData = null;
    let shouldPushManifest = Boolean(manifestMeta.dirty);
    let latestGroupsSha = remoteGroupsSha;

    if (remoteGroupsSha !== manifestMeta.sha) {
      const remoteGroupsFile = await client.getFileText("groups.json");
      if (!remoteGroupsFile) {
        lastError = {
          kind: "uninitialized",
          message: "groups.json を取得できませんでした。",
        };
        await saveSyncState();
        return { outcome: "uninitialized", pushed: false };
      }

      latestGroupsSha = remoteGroupsFile.sha;
      const parsed = parseGroupsJson(remoteGroupsFile.content);
      if (!parsed.ok) {
        // Immediately abort destructive sync while keeping local IndexedDB untouched.
        lastError = {
          kind: "groups_json_invalid",
          message: `groups.json の形式が正しくありません (${parsed.kind}): ${parsed.message}`,
          parseKind: parsed.kind,
          detail: parsed.message,
          detectedAt: nowDate().toISOString(),
        };
        await saveSyncState();
        return { outcome: "groups_json_invalid", pushed: false, renumbered: [] };
      }
      remoteGroupsData = parsed.data;
    }

    /** @type {Array<{ oldId: string, newId: string, oldFile: string, newFile: string }>} */
    let renumbered = [];

    if (remoteGroupsData) {
      const deletedSet = new Set(deletedGroupIds);
      const localById = new Map(localGroups.map((g) => [g.id, g]));
      const newGroupIds = localGroups.filter((g) => g.isNew).map((g) => g.id);
      const renamedGroupIds = localGroups.filter((g) => g.renamed).map((g) => g.id);

      const localManifestView = {
        nextId: manifestMeta.nextId,
        groups: localGroups.map(({ id, name, file }) => ({ id, name, file })),
      };

      let finalManifestData;

      if (manifestMeta.dirty || newGroupIds.length > 0 || renamedGroupIds.length > 0 || deletedSet.size > 0) {
        const filteredRemoteData = {
          nextId: remoteGroupsData.nextId,
          groups: remoteGroupsData.groups.filter((g) => !deletedSet.has(g.id)),
        };
        const merged = mergeGroupsManifest(filteredRemoteData, localManifestView, {
          newGroupIds,
          renamedGroupIds,
          preserveLocalOrder: Boolean(manifestMeta.reordered),
        });
        finalManifestData = merged.data;
        renumbered = merged.renumbered;
        shouldPushManifest = true;
      } else {
        finalManifestData = remoteGroupsData;
      }

      // Apply renumbering for colliding new local groups before task push.
      const storedUiState = renumbered.length > 0 ? await storage.getMeta(META_KEYS.UI_STATE) : null;
      let updatedUiSelectedId = storedUiState?.selectedGroupId ?? null;

      for (const item of renumbered) {
        const oldRecord = localById.get(item.oldId);
        if (oldRecord) {
          const updatedRecord = {
            ...oldRecord,
            id: item.newId,
            file: item.newFile,
            sha: null,
            dirty: true,
            isNew: true,
          };
          localById.delete(item.oldId);
          localById.set(item.newId, updatedRecord);
          await storage.deleteGroup(item.oldId);
          await storage.putGroup(updatedRecord);
        }

        if (updatedUiSelectedId === item.oldId) {
          updatedUiSelectedId = item.newId;
        }

        // Keep pending archive queue aligned if any entry referenced oldId.
        const archiveItems = await storage.getAllArchiveQueue();
        for (const qItem of archiveItems) {
          if (qItem.groupId === item.oldId) {
            await storage.deleteArchiveQueueItem(qItem.id);
            await storage.enqueueArchive({
              ...qItem,
              groupId: item.newId,
              archiveFile: buildArchiveFilePath(item.newId, qItem.year),
            });
          }
        }
      }

      if (
        storedUiState &&
        updatedUiSelectedId &&
        updatedUiSelectedId !== storedUiState.selectedGroupId
      ) {
        await storage.putMeta(META_KEYS.UI_STATE, {
          ...storedUiState,
          selectedGroupId: updatedUiSelectedId,
        });
      }

      // Reconcile local groups list with finalManifestData.
      const finalIds = new Set(finalManifestData.groups.map((g) => g.id));
      for (const existing of localGroups) {
        if (!finalIds.has(existing.id) && !renumbered.some((r) => r.oldId === existing.id)) {
          await storage.deleteGroup(existing.id);
        }
      }

      const timestampIso = nowDate().toISOString();
      // Re-read current groups before persisting manifest reconciliation so edits
      // made during the groups.json GET request are never overwritten.
      const freshGroupsBeforeReconcile = await storage.getAllGroups();
      const freshById = new Map(freshGroupsBeforeReconcile.map((g) => [g.id, g]));
      const reconciledGroups = finalManifestData.groups.map((entry, index) => {
        const existing = freshById.get(entry.id) ?? localById.get(entry.id);
        if (existing) {
          return {
            ...existing,
            name: entry.name,
            file: entry.file,
            order: index,
          };
        }
        return {
          id: entry.id,
          name: entry.name,
          file: entry.file,
          order: index,
          markdown: `# ${entry.name}\n\n`,
          sha: null,
          dirty: false,
          isNew: false,
          renamed: false,
          updatedAt: timestampIso,
        };
      });

      localGroups = reconciledGroups;
      manifestMeta = {
        ...manifestMeta,
        nextId: finalManifestData.nextId,
        sha: latestGroupsSha,
      };
      await storage.putGroups(localGroups);
      await storage.putMeta(META_KEYS.MANIFEST, manifestMeta);
    }

    let didPush = false;
    let detectedConflict = false;

    // Step 3-1 (Sequential): Push unuploaded image assets to assets/.
    const allAssets = await storage.getAllAssets();
    for (const asset of allAssets) {
      if (asset.uploaded === true) {
        continue;
      }
      const assetPath = `assets/${asset.filename}`;
      if (!treeMap.has(assetPath)) {
        const arrayBuffer = await asset.blob.arrayBuffer();
        const bytes = new Uint8Array(arrayBuffer);
        await client.putFileBytes(assetPath, bytes, {
          message: `asset: upload ${assetPath}`,
        });
        didPush = true;
      }
      await storage.putAsset({
        ...asset,
        uploaded: true,
      });
    }

    /**
     * Persist a synchronized group result with a CAS check so local edits arriving
     * mid-request are never clobbered by stale snapshots.
     * @param {{
     *   group: { id: string, markdown: string, sha: string | null, dirty: boolean, isNew: boolean, renamed: boolean, updatedAt: string },
     *   snapshotMarkdown: string,
     *   nextMarkdown: string,
     *   nextSha: string,
     *   advanceShaOnRace?: boolean,
     *   rejectIfDirty?: boolean,
     *   clearFlags?: boolean
     * }} params
     */
    async function commitGroupSyncResult({
      group,
      snapshotMarkdown,
      nextMarkdown,
      nextSha,
      advanceShaOnRace = false,
      rejectIfDirty = false,
      clearFlags = true,
    }) {
      // On clean pushes, nextSha represents snapshotMarkdown itself: advance in-memory base SHA
      // synchronously before any await so concurrent edits (e.g. rapid moveTaskToGroup while a
      // sibling group is pushing) never rewind IndexedDB's SHA back to the pre-push value.
      if (advanceShaOnRace) {
        store.syncGroupBaseSha?.(group.id, nextSha);
      }

      const latest = await storage.getGroup(group.id);
      if (!latest) {
        resyncRequested = true;
        return;
      }

      const memGroup = store.getState().groups.find((g) => g.id === group.id) ?? null;
      const inMemoryChanged =
        Boolean(memGroup) &&
        (memGroup.markdown !== snapshotMarkdown || (rejectIfDirty && Boolean(memGroup.dirty)));
      const storageChanged =
        latest.markdown !== snapshotMarkdown || (rejectIfDirty && Boolean(latest.dirty));

      if (storageChanged || inMemoryChanged) {
        if (advanceShaOnRace) {
          // Concurrent local edit arrived while PUT was in flight: keep newest Markdown,
          // advance base SHA to the commit we just pushed, and queue one follow-up push.
          const newestMarkdown =
            inMemoryChanged && memGroup ? memGroup.markdown : latest.markdown;
          await storage.putGroup({
            ...latest,
            markdown: newestMarkdown,
            sha: nextSha,
            dirty: true,
            isNew: false,
          });
        }
        resyncRequested = true;
        return;
      }

      if (!advanceShaOnRace) {
        // Conflict merge or pure pull committed with no concurrent edit: keep in-memory SHA synced.
        store.syncGroupBaseSha?.(group.id, nextSha);
      }

      const timestamp = nowDate().toISOString();
      group.markdown = nextMarkdown;
      group.sha = nextSha;
      group.updatedAt = timestamp;
      if (clearFlags) {
        group.dirty = false;
        group.isNew = false;
        group.renamed = false;
        group.conflictResolved = false;
      }

      await storage.putGroup({
        ...latest,
        markdown: nextMarkdown,
        sha: nextSha,
        updatedAt: timestamp,
        ...(clearFlags
          ? { dirty: false, isNew: false, renamed: false, conflictResolved: false }
          : {}),
      });
    }

    /**
     * Pull the latest remote file for a group, perform a non-destructive conflict merge,
     * push if needed, and commit the result with CAS protection.
     */
    async function mergeAndPushConflictedGroup(group, snapshotMarkdown, fallbackSha) {
      const remoteFile = await client.getFileText(group.file);
      const remoteMarkdown = remoteFile ? remoteFile.content : `# ${group.name}\n\n`;
      const remoteCurrentSha = remoteFile ? remoteFile.sha : fallbackSha;

      const merged = mergeConflictedMarkdown(
        remoteMarkdown,
        snapshotMarkdown,
        formatLocalDateTime(nowDate()),
      );

      let nextSha = remoteCurrentSha;
      if (merged.hasConflict) {
        detectedConflict = true;
        const putRes = await client.putFileText(group.file, merged.markdown, {
          message: `conflict: merge ${group.file} (${group.name})`,
          sha: remoteCurrentSha,
        });
        didPush = true;
        nextSha = putRes.sha;
      }

      await commitGroupSyncResult({
        group,
        snapshotMarkdown,
        nextMarkdown: merged.markdown,
        nextSha,
      });
    }

    // Step 3-2 (Sequential): Pull & Push task Markdown files (tasks/*.md) with CAS guards
    // so local edits arriving mid-request are never clobbered by stale snapshots.
    for (let i = 0; i < localGroups.length; i += 1) {
      const group = localGroups[i];
      const remoteSha = treeMap.get(group.file) ?? null;

      if (group.dirty || group.isNew) {
        const snapshotMarkdown = group.markdown;
        if (remoteSha === null || remoteSha === group.sha) {
          try {
            const action = remoteSha ? "update" : "create";
            const commitMessage = group.conflictResolved
              ? `conflict: resolve ${group.file} (${group.name})`
              : `sync: ${action} ${group.file} (${group.name})`;
            const putRes = await client.putFileText(group.file, snapshotMarkdown, {
              message: commitMessage,
              sha: remoteSha,
            });
            didPush = true;

            await commitGroupSyncResult({
              group,
              snapshotMarkdown,
              nextMarkdown: snapshotMarkdown,
              nextSha: putRes.sha,
              advanceShaOnRace: true,
            });
          } catch (error) {
            const isStaleShaConflict =
              error instanceof RemoteStorageError &&
              (error.code === "conflict" || error.status === 422);
            if (!isStaleShaConflict) {
              throw error;
            }
            // Self-heal stale tree SHA or interrupted prior PUT by fetching latest and merging.
            await mergeAndPushConflictedGroup(group, snapshotMarkdown, remoteSha);
          }
        } else {
          // Base SHA mismatch -> pull remote latest and perform non-destructive merge (spec 7.1).
          await mergeAndPushConflictedGroup(group, snapshotMarkdown, remoteSha);
        }
      } else if (remoteSha !== null && remoteSha !== group.sha) {
        // Remote changed while local is clean -> Pull and overwrite local cache unless edited mid-pull.
        const snapshotMarkdown = group.markdown;
        const remoteFile = await client.getFileText(group.file);
        if (remoteFile) {
          await commitGroupSyncResult({
            group,
            snapshotMarkdown,
            nextMarkdown: remoteFile.content,
            nextSha: remoteFile.sha,
            rejectIfDirty: true,
            clearFlags: false,
          });
        }
      }
    }

    // Step 3-3 (Sequential): Delete removed group task files and push groups.json if needed.
    for (const deletedId of deletedGroupIds) {
      const deletedPath = buildTaskFilePath(deletedId);
      const remoteDeletedSha = treeMap.get(deletedPath) ?? null;
      if (remoteDeletedSha) {
        await client.deleteFile(deletedPath, {
          message: `sync: delete ${deletedPath}`,
          sha: remoteDeletedSha,
        });
        didPush = true;
      }
    }

    if (shouldPushManifest) {
      const manifestPayload = {
        nextId: manifestMeta.nextId,
        groups: localGroups.map(({ id, name, file }) => ({ id, name, file })),
      };
      const serialized = serializeGroupsJson(manifestPayload);
      const putRes = await client.putFileText("groups.json", serialized, {
        message: "sync: update groups.json",
        sha: latestGroupsSha,
      });
      didPush = true;
      store.syncManifestBaseSha?.(putRes.sha);

      const latestManifest = await storage.getMeta(META_KEYS.MANIFEST);
      const latestGroupsAfterManifestPush = await storage.getAllGroups();
      const pushedGroupIds = manifestPayload.groups.map((g) => g.id);
      const latestGroupIds = latestGroupsAfterManifestPush.map((g) => g.id);
      const orderChangedMidPush =
        latestGroupIds.length !== pushedGroupIds.length ||
        latestGroupIds.some((id, idx) => id !== pushedGroupIds[idx]);
      const pushedDeletedSet = new Set(deletedGroupIds);
      const remainingDeletedIds = Array.isArray(latestManifest?.deletedGroupIds)
        ? latestManifest.deletedGroupIds.filter((id) => !pushedDeletedSet.has(id))
        : [];
      const manifestChangedMidPush =
        orderChangedMidPush ||
        (Boolean(latestManifest) &&
          (latestManifest.nextId !== manifestMeta.nextId || remainingDeletedIds.length > 0));

      manifestMeta = {
        nextId: latestManifest?.nextId ?? manifestMeta.nextId,
        sha: putRes.sha,
        dirty: manifestChangedMidPush,
        reordered: orderChangedMidPush,
        deletedGroupIds: remainingDeletedIds,
      };
      await storage.putMeta(META_KEYS.MANIFEST, manifestMeta);
      if (manifestChangedMidPush) {
        resyncRequested = true;
      }
    }

    // Step 3-4 (Sequential): Batch pending archiveQueue entries per archiveFile and append
    // to archive/{id}_{year}.md so consecutive deletes/archives produce a single clean commit.
    const pendingArchives = await storage.getAllArchiveQueue();
    /** @type {Map<string, typeof pendingArchives>} */
    const archiveBatches = new Map();
    for (const item of pendingArchives) {
      const bucket = archiveBatches.get(item.archiveFile);
      if (bucket) {
        bucket.push(item);
      } else {
        archiveBatches.set(item.archiveFile, [item]);
      }
    }

    for (const [archiveFile, items] of archiveBatches.entries()) {
      const existingArchive = await client.getFileText(archiveFile);
      const firstItem = items[0];
      const groupLabel = firstItem.groupName || firstItem.groupId;

      let content = existingArchive
        ? existingArchive.content.trimEnd()
        : `# ${groupLabel} (${firstItem.year} アーカイブ)`;
      let hasBody = Boolean(existingArchive && existingArchive.content.trim().length > 0);

      let totalTaskCount = 0;
      let hasDeletedGroup = false;

      for (const item of items) {
        const block = String(item.markdownBlock ?? "").trim();
        if (!block) {
          continue;
        }
        const isHeadingBlock = block.startsWith("## ");
        if (!hasBody) {
          content = content ? `${content}\n\n${block}` : block;
          hasBody = true;
        } else if (isHeadingBlock) {
          content = `${content}\n\n${block}`;
        } else {
          content = `${content}\n${block}`;
        }
        totalTaskCount += Number(item.taskCount ?? 0);
        if (item.kind === "deleted_group") {
          hasDeletedGroup = true;
        }
      }

      const nextArchiveContent = `${content}\n`;
      const commitMessage = hasDeletedGroup
        ? `archive: archive deleted group ${archiveFile} (${groupLabel})`
        : `archive: append ${totalTaskCount} task(s) to ${archiveFile} (${groupLabel})`;

      await client.putFileText(archiveFile, nextArchiveContent, {
        message: commitMessage,
        sha: existingArchive?.sha ?? null,
      });
      for (const item of items) {
        await storage.deleteArchiveQueueItem(item.id);
      }
      didPush = true;
    }

    // Step 4: Reload in-memory store, run local asset cache GC, precache active remote assets,
    // and persist sync metadata.
    await store.reloadFromStorage();
    await store.runLocalAssetGc();

    lastError = null;
    await precacheActiveAssets(treeMap);

    lastSyncedAt = nowDate().toISOString();
    // Clear cached ETag when we pushed commits so the next check fetches the new tree ETag.
    lastTreeETag = didPush ? null : tree.etag ?? null;
    await saveSyncState();

    if (renumbered.length > 0) {
      onGroupsRenumbered?.(renumbered);
    }

    return {
      outcome: "synced",
      pushed: didPush,
      detectedConflict,
      renumbered,
    };
  }

  /**
   * Run synchronization protected by a single mutex.
   * Local edits arriving during an active sync set resyncRequested so one follow-up cycle runs.
   * @param {"manual" | "startup" | "visibility" | "online" | "local_edit" | "poll"} [reason="manual"]
   */
  async function syncNow(reason = "manual") {
    if (isSyncing) {
      if (reason === "local_edit") {
        resyncRequested = true;
      }
      return activeSyncPromise;
    }

    isSyncing = true;
    resyncRequested = false;
    emitStatus();

    const runLoop = (async () => {
      let lastResult = { outcome: "skipped" };
      try {
        do {
          resyncRequested = false;
          lastResult = await executeSyncCycle();
        } while (
          resyncRequested &&
          (lastResult.outcome === "synced" || lastResult.outcome === "not_modified")
        );
      } catch (error) {
        if (error instanceof RemoteStorageError) {
          lastError = {
            kind: error.code,
            message: error.message,
          };
          if (error.code !== "network") {
            lastTreeETag = null;
          }
        } else {
          lastError = {
            kind: "api_error",
            message: error instanceof Error ? error.message : String(error),
          };
          lastTreeETag = null;
        }
        try {
          await store.reloadFromStorage();
        } catch {
          // Keep error reporting intact even if storage reload fails transiently.
        }
        try {
          await saveSyncState();
        } catch {
          // Never mask the original sync error if persisting sync metadata fails.
        }
        lastResult = { outcome: "error", error: lastError };
      } finally {
        isSyncing = false;
        lastSyncFinishedMs = nowDate().getTime();
        emitStatus();
      }
      return lastResult;
    })();

    activeSyncPromise = runLoop;
    return runLoop;
  }

  /**
   * Precache any image assets referenced by active tasks that are not yet stored in IndexedDB
   * so folded thumbnails remain viewable offline without prior manual expansion.
   * @param {Map<string, string> | null} [treeMap=null]
   */
  async function precacheActiveAssets(treeMap = null) {
    if (!isOnline()) {
      return;
    }
    const groups = await storage.getAllGroups();
    const referenced = new Set();
    for (const group of groups) {
      for (const filename of extractReferencedAssets(group.markdown)) {
        referenced.add(filename);
      }
    }
    if (referenced.size === 0) {
      return;
    }

    const cachedAssets = await storage.getAllAssets();
    const cachedSet = new Set(cachedAssets.map((asset) => asset.filename));

    for (const filename of referenced) {
      if (cachedSet.has(filename)) {
        continue;
      }
      if (treeMap) {
        if (!treeMap.has(`assets/${filename}`)) {
          knownMissingRemoteAssets.add(filename);
          continue;
        }
      } else if (knownMissingRemoteAssets.has(filename)) {
        continue;
      }
      const blob = await fetchRemoteAsset(filename);
      if (!blob && isOnline()) {
        knownMissingRemoteAssets.add(filename);
      }
    }
  }

  /**
   * Fetch a missing image asset on demand from the private GitHub repository and cache it in IndexedDB.
   * Deduplicates concurrent requests for the same filename.
   * @param {string} filename
   * @returns {Promise<Blob | null>}
   */
  async function fetchRemoteAsset(filename) {
    const existingBlob = await store.getAssetBlob(filename);
    if (existingBlob) {
      return existingBlob;
    }

    const settings = getSettings();
    if (!isGitHubConfigured(settings) || !isOnline()) {
      return null;
    }

    const activePromise = inFlightAssets.get(filename);
    if (activePromise) {
      return activePromise;
    }

    const fetchPromise = (async () => {
      try {
        const client = createClient(settings);
        const file = await client.getFileBytes(`assets/${filename}`);
        if (!file) {
          return null;
        }
        const blob = new Blob([file.bytes], { type: "image/jpeg" });
        await store.cacheRemoteAsset(filename, blob);
        return blob;
      } catch (error) {
        if (error instanceof RemoteStorageError && error.code === "unauthorized") {
          lastError = { kind: "unauthorized", message: error.message };
          await saveSyncState();
          emitStatus();
        }
        return null;
      } finally {
        inFlightAssets.delete(filename);
      }
    })();

    inFlightAssets.set(filename, fetchPromise);
    return fetchPromise;
  }

  return {
    init: loadPersistedSyncState,
    syncNow,
    fetchRemoteAsset,
    getStatus: buildStatusSnapshot,
    notifyStatusChanged: emitStatus,
    clearError: async () => {
      lastError = null;
      await saveSyncState();
      emitStatus();
    },
  };
}
