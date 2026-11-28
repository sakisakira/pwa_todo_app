// Local-first application store coordinating domain logic and persistent storage.

import { allocateGroupEntry, createInitialGroupsData } from "../domain/groups.js";
import { parseTaskDocument, serializeTaskDocument } from "../domain/markdown.js";
import { isValidDateString } from "../domain/recurrence.js";

const META_KEY_MANIFEST = "manifest";
const META_KEY_UI_STATE = "uiState";

/**
 * Reorder an item within an array and return a new array.
 * @template T
 * @param {T[]} list
 * @param {number} fromIndex
 * @param {number} toIndex
 * @returns {T[]}
 */
function moveArrayItem(list, fromIndex, toIndex) {
  if (
    fromIndex < 0 ||
    fromIndex >= list.length ||
    toIndex < 0 ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return list;
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Ensure a parsed document has a primary "main" section and return it.
 * @param {ReturnType<typeof parseTaskDocument>} doc
 */
function ensureMainSection(doc) {
  let mainSection = doc.sections.find((section) => section.type === "main");
  if (!mainSection) {
    mainSection = { type: "main", heading: null, tasks: [] };
    doc.sections.unshift(mainSection);
  }
  return mainSection;
}

/**
 * Create the local ToDo application store backed by an injected storage adapter.
 * @param {ReturnType<import("./db.js").createMemoryStorageAdapter>} storage
 * @param {{ now?: () => string }} [options={}]
 */
export function createTodoStore(storage, options = {}) {
  const now = options.now ?? (() => new Date().toISOString());

  /** @type {Array<{ id: string, name: string, file: string, order: number, markdown: string, sha: string | null, dirty: boolean, isNew: boolean, renamed: boolean, updatedAt: string }>} */
  let groups = [];

  /** @type {{ nextId: number, sha: string | null, dirty: boolean, deletedGroupIds: string[] }} */
  let manifestMeta = {
    nextId: 2,
    sha: null,
    dirty: false,
    deletedGroupIds: [],
  };

  /** @type {string | null} */
  let selectedGroupId = null;

  /** @type {Set<(state: ReturnType<typeof getState>) => void>} */
  const listeners = new Set();

  function getSelectedGroup() {
    if (!selectedGroupId) {
      return groups[0] ?? null;
    }
    return groups.find((group) => group.id === selectedGroupId) ?? groups[0] ?? null;
  }

  function getDirtyCount() {
    const dirtyGroups = groups.filter((group) => group.dirty).length;
    return dirtyGroups + (manifestMeta.dirty ? 1 : 0);
  }

  function getState() {
    const selectedGroup = getSelectedGroup();
    const selectedDocument = selectedGroup ? parseTaskDocument(selectedGroup.markdown) : null;
    return {
      groups: groups.map((group) => ({ ...group })),
      selectedGroupId: selectedGroup ? selectedGroup.id : null,
      selectedGroup: selectedGroup ? { ...selectedGroup } : null,
      selectedDocument,
      manifestMeta: {
        ...manifestMeta,
        deletedGroupIds: [...manifestMeta.deletedGroupIds],
      },
      dirtyCount: getDirtyCount(),
    };
  }

  function emit() {
    const snapshot = getState();
    for (const listener of listeners) {
      listener(snapshot);
    }
  }

  /**
   * Find a group record by ID or throw if missing.
   * @param {string} groupId
   */
  function requireGroup(groupId) {
    const found = groups.find((group) => group.id === groupId);
    if (!found) {
      throw new Error(`Group not found: "${groupId}"`);
    }
    return found;
  }

  /**
   * Parse, mutate, re-serialize, and persist a group's Markdown document.
   * @param {string} groupId
   * @param {(doc: ReturnType<typeof parseTaskDocument>) => boolean | void} mutator
   */
  async function mutateGroupDocument(groupId, mutator) {
    const group = requireGroup(groupId);
    const doc = parseTaskDocument(group.markdown);
    if (!doc.title) {
      doc.title = group.name;
    }

    const changed = mutator(doc);
    if (changed === false) {
      return;
    }

    group.markdown = serializeTaskDocument(doc);
    group.dirty = true;
    group.updatedAt = now();

    await storage.putGroup(group);
    emit();
  }

  return {
    getState,

    /**
     * Subscribe to store state changes. Returns an unsubscribe callback.
     * @param {(state: ReturnType<typeof getState>) => void} listener
     */
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /**
     * Load persisted state from storage, bootstrapping the initial Inbox if empty.
     */
    async init() {
      const storedGroups = await storage.getAllGroups();
      const storedManifest = await storage.getMeta(META_KEY_MANIFEST);
      const storedUiState = await storage.getMeta(META_KEY_UI_STATE);

      if (storedGroups.length === 0) {
        const initial = createInitialGroupsData();
        const timestamp = now();
        groups = initial.groups.map((entry, index) => ({
          id: entry.id,
          name: entry.name,
          file: entry.file,
          order: index,
          markdown: serializeTaskDocument({
            title: entry.name,
            sections: [{ type: "main", heading: null, tasks: [] }],
          }),
          sha: null,
          dirty: false,
          isNew: false,
          renamed: false,
          updatedAt: timestamp,
        }));
        manifestMeta = {
          nextId: initial.nextId,
          sha: null,
          dirty: false,
          deletedGroupIds: [],
        };
        selectedGroupId = groups[0].id;

        await storage.putGroups(groups);
        await storage.putMeta(META_KEY_MANIFEST, manifestMeta);
        await storage.putMeta(META_KEY_UI_STATE, { selectedGroupId });
      } else {
        groups = storedGroups;
        manifestMeta = storedManifest
          ? {
              nextId: storedManifest.nextId,
              sha: storedManifest.sha ?? null,
              dirty: Boolean(storedManifest.dirty),
              deletedGroupIds: Array.isArray(storedManifest.deletedGroupIds)
                ? [...storedManifest.deletedGroupIds]
                : [],
            }
          : {
              nextId: groups.length + 1,
              sha: null,
              dirty: false,
              deletedGroupIds: [],
            };

        const preferredId = storedUiState?.selectedGroupId;
        selectedGroupId =
          preferredId && groups.some((group) => group.id === preferredId)
            ? preferredId
            : groups[0].id;
      }

      emit();
      return getState();
    },

    /**
     * Switch the active group and remember the selection locally.
     * @param {string} groupId
     */
    async selectGroup(groupId) {
      requireGroup(groupId);
      if (selectedGroupId === groupId) {
        return;
      }
      selectedGroupId = groupId;
      await storage.putMeta(META_KEY_UI_STATE, { selectedGroupId });
      emit();
    },

    /**
     * Create a new group with 4-digit ID allocation and select it.
     * @param {string} name
     * @param {string} [slug=""]
     */
    async createGroup(name, slug = "") {
      const trimmedName = String(name ?? "").trim();
      if (!trimmedName) {
        throw new Error("Group name must not be empty.");
      }

      const { entry, nextId } = allocateGroupEntry(manifestMeta.nextId, trimmedName, slug);
      const record = {
        id: entry.id,
        name: entry.name,
        file: entry.file,
        order: groups.length,
        markdown: serializeTaskDocument({
          title: entry.name,
          sections: [{ type: "main", heading: null, tasks: [] }],
        }),
        sha: null,
        dirty: true,
        isNew: true,
        renamed: false,
        updatedAt: now(),
      };

      groups.push(record);
      manifestMeta.nextId = nextId;
      manifestMeta.dirty = true;
      selectedGroupId = record.id;

      await storage.putGroup(record);
      await storage.putMeta(META_KEY_MANIFEST, manifestMeta);
      await storage.putMeta(META_KEY_UI_STATE, { selectedGroupId });
      emit();
      return { ...record };
    },

    /**
     * Rename a group and keep its Markdown H1 title synchronized.
     * @param {string} groupId
     * @param {string} newName
     */
    async renameGroup(groupId, newName) {
      const trimmedName = String(newName ?? "").trim();
      if (!trimmedName) {
        throw new Error("Group name must not be empty.");
      }

      const group = requireGroup(groupId);
      if (group.name === trimmedName) {
        return;
      }

      const doc = parseTaskDocument(group.markdown);
      doc.title = trimmedName;

      group.name = trimmedName;
      group.markdown = serializeTaskDocument(doc);
      group.dirty = true;
      group.renamed = true;
      group.updatedAt = now();
      manifestMeta.dirty = true;

      await storage.putGroup(group);
      await storage.putMeta(META_KEY_MANIFEST, manifestMeta);
      emit();
    },

    /**
     * Reorder groups and persist the updated sequence.
     * @param {number} fromIndex
     * @param {number} toIndex
     */
    async reorderGroup(fromIndex, toIndex) {
      const reordered = moveArrayItem(groups, fromIndex, toIndex);
      if (reordered === groups) {
        return;
      }
      groups = reordered.map((group, index) => ({
        ...group,
        order: index,
      }));
      manifestMeta.dirty = true;

      await storage.putGroups(groups);
      await storage.putMeta(META_KEY_MANIFEST, manifestMeta);
      emit();
    },

    /**
     * Delete a group unless it is the last remaining group.
     * @param {string} groupId
     */
    async deleteGroup(groupId) {
      if (groups.length <= 1) {
        throw new Error("Cannot delete the last remaining group.");
      }
      const target = requireGroup(groupId);
      groups = groups
        .filter((group) => group.id !== groupId)
        .map((group, index) => ({ ...group, order: index }));

      if (!target.isNew && !manifestMeta.deletedGroupIds.includes(target.id)) {
        manifestMeta.deletedGroupIds.push(target.id);
      }
      manifestMeta.dirty = true;

      if (selectedGroupId === groupId) {
        selectedGroupId = groups[0].id;
      }

      await storage.deleteGroup(groupId);
      await storage.putGroups(groups);
      await storage.putMeta(META_KEY_MANIFEST, manifestMeta);
      await storage.putMeta(META_KEY_UI_STATE, { selectedGroupId });
      emit();
    },

    /**
     * Add a new task to the primary section of a group.
     * @param {string} groupId
     * @param {{ title: string, due?: string | null }} input
     */
    async addTask(groupId, input) {
      const trimmedTitle = String(input?.title ?? "").trim();
      if (!trimmedTitle) {
        throw new Error("Task title must not be empty.");
      }
      const due = input?.due && isValidDateString(input.due) ? input.due : null;

      await mutateGroupDocument(groupId, (doc) => {
        const mainSection = ensureMainSection(doc);
        mainSection.tasks.push({
          title: trimmedTitle,
          completed: false,
          due,
          repeat: null,
          subtasks: [],
          images: [],
        });
      });
    },

    /**
     * Update an existing task's title and/or due date.
     * @param {string} groupId
     * @param {number} sectionIndex
     * @param {number} taskIndex
     * @param {{ title?: string, due?: string | null }} patch
     */
    async updateTask(groupId, sectionIndex, taskIndex, patch) {
      await mutateGroupDocument(groupId, (doc) => {
        const task = doc.sections[sectionIndex]?.tasks[taskIndex];
        if (!task) {
          return false;
        }
        if (patch.title !== undefined) {
          const trimmed = String(patch.title).trim();
          if (!trimmed) {
            throw new Error("Task title must not be empty.");
          }
          task.title = trimmed;
        }
        if (patch.due !== undefined) {
          task.due = patch.due && isValidDateString(patch.due) ? patch.due : null;
        }
        return true;
      });
    },

    /**
     * Toggle the completion checkbox of a task.
     * @param {string} groupId
     * @param {number} sectionIndex
     * @param {number} taskIndex
     */
    async toggleTask(groupId, sectionIndex, taskIndex) {
      await mutateGroupDocument(groupId, (doc) => {
        const task = doc.sections[sectionIndex]?.tasks[taskIndex];
        if (!task) {
          return false;
        }
        task.completed = !task.completed;
        return true;
      });
    },

    /**
     * Remove a task from a group.
     * @param {string} groupId
     * @param {number} sectionIndex
     * @param {number} taskIndex
     */
    async deleteTask(groupId, sectionIndex, taskIndex) {
      await mutateGroupDocument(groupId, (doc) => {
        const section = doc.sections[sectionIndex];
        if (!section || !section.tasks[taskIndex]) {
          return false;
        }
        section.tasks.splice(taskIndex, 1);
        return true;
      });
    },

    /**
     * Reorder a task within the same section.
     * @param {string} groupId
     * @param {number} sectionIndex
     * @param {number} fromIndex
     * @param {number} toIndex
     */
    async reorderTask(groupId, sectionIndex, fromIndex, toIndex) {
      await mutateGroupDocument(groupId, (doc) => {
        const section = doc.sections[sectionIndex];
        if (!section) {
          return false;
        }
        const reordered = moveArrayItem(section.tasks, fromIndex, toIndex);
        if (reordered === section.tasks) {
          return false;
        }
        section.tasks = reordered;
        return true;
      });
    },

    /**
     * Move a task (with subtasks and image links) to another group.
     * Both source and destination groups are updated atomically and marked dirty.
     * @param {string} fromGroupId
     * @param {number} sectionIndex
     * @param {number} taskIndex
     * @param {string} toGroupId
     */
    async moveTaskToGroup(fromGroupId, sectionIndex, taskIndex, toGroupId) {
      if (fromGroupId === toGroupId) {
        return;
      }

      const sourceGroup = requireGroup(fromGroupId);
      const targetGroup = requireGroup(toGroupId);

      const sourceDoc = parseTaskDocument(sourceGroup.markdown);
      if (!sourceDoc.title) {
        sourceDoc.title = sourceGroup.name;
      }
      const sourceSection = sourceDoc.sections[sectionIndex];
      if (!sourceSection || !sourceSection.tasks[taskIndex]) {
        return;
      }

      const [movedTask] = sourceSection.tasks.splice(taskIndex, 1);

      const targetDoc = parseTaskDocument(targetGroup.markdown);
      if (!targetDoc.title) {
        targetDoc.title = targetGroup.name;
      }
      const targetMainSection = ensureMainSection(targetDoc);
      targetMainSection.tasks.push(movedTask);

      const timestamp = now();
      sourceGroup.markdown = serializeTaskDocument(sourceDoc);
      sourceGroup.dirty = true;
      sourceGroup.updatedAt = timestamp;

      targetGroup.markdown = serializeTaskDocument(targetDoc);
      targetGroup.dirty = true;
      targetGroup.updatedAt = timestamp;

      await storage.putGroups([sourceGroup, targetGroup]);
      emit();
    },

    /**
     * Add a subtask under an existing task.
     * @param {string} groupId
     * @param {number} sectionIndex
     * @param {number} taskIndex
     * @param {string} title
     */
    async addSubtask(groupId, sectionIndex, taskIndex, title) {
      const trimmedTitle = String(title ?? "").trim();
      if (!trimmedTitle) {
        throw new Error("Subtask title must not be empty.");
      }

      await mutateGroupDocument(groupId, (doc) => {
        const task = doc.sections[sectionIndex]?.tasks[taskIndex];
        if (!task) {
          return false;
        }
        task.subtasks.push({
          title: trimmedTitle,
          completed: false,
        });
        return true;
      });
    },

    /**
     * Update the title of an existing subtask.
     * @param {string} groupId
     * @param {number} sectionIndex
     * @param {number} taskIndex
     * @param {number} subtaskIndex
     * @param {string} title
     */
    async updateSubtask(groupId, sectionIndex, taskIndex, subtaskIndex, title) {
      const trimmedTitle = String(title ?? "").trim();
      if (!trimmedTitle) {
        throw new Error("Subtask title must not be empty.");
      }

      await mutateGroupDocument(groupId, (doc) => {
        const subtask = doc.sections[sectionIndex]?.tasks[taskIndex]?.subtasks[subtaskIndex];
        if (!subtask) {
          return false;
        }
        subtask.title = trimmedTitle;
        return true;
      });
    },

    /**
     * Toggle a subtask checkbox.
     * @param {string} groupId
     * @param {number} sectionIndex
     * @param {number} taskIndex
     * @param {number} subtaskIndex
     */
    async toggleSubtask(groupId, sectionIndex, taskIndex, subtaskIndex) {
      await mutateGroupDocument(groupId, (doc) => {
        const subtask = doc.sections[sectionIndex]?.tasks[taskIndex]?.subtasks[subtaskIndex];
        if (!subtask) {
          return false;
        }
        subtask.completed = !subtask.completed;
        return true;
      });
    },

    /**
     * Delete a subtask from a task.
     * @param {string} groupId
     * @param {number} sectionIndex
     * @param {number} taskIndex
     * @param {number} subtaskIndex
     */
    async deleteSubtask(groupId, sectionIndex, taskIndex, subtaskIndex) {
      await mutateGroupDocument(groupId, (doc) => {
        const task = doc.sections[sectionIndex]?.tasks[taskIndex];
        if (!task || !task.subtasks[subtaskIndex]) {
          return false;
        }
        task.subtasks.splice(subtaskIndex, 1);
        return true;
      });
    },

    /**
     * Reorder a subtask within its parent task.
     * @param {string} groupId
     * @param {number} sectionIndex
     * @param {number} taskIndex
     * @param {number} fromIndex
     * @param {number} toIndex
     */
    async reorderSubtask(groupId, sectionIndex, taskIndex, fromIndex, toIndex) {
      await mutateGroupDocument(groupId, (doc) => {
        const task = doc.sections[sectionIndex]?.tasks[taskIndex];
        if (!task) {
          return false;
        }
        const reordered = moveArrayItem(task.subtasks, fromIndex, toIndex);
        if (reordered === task.subtasks) {
          return false;
        }
        task.subtasks = reordered;
        return true;
      });
    },
  };
}
