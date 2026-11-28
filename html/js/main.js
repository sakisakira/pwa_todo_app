// Application entry point connecting IndexedDB storage, todoStore, and UI components.

import { createIndexedDbAdapter } from "./storage/db.js";
import { createBlobUrlManager } from "./storage/imagePipeline.js";
import { createTodoStore } from "./storage/todoStore.js";
import { initGroupSidebar } from "./ui/groupSidebar.js";
import { initTaskList } from "./ui/taskList.js";

export const APP_VERSION = "0.5.0";

/**
 * Control full-screen mobile view switching between the group list and active task list.
 * @param {Document} doc
 * @returns {{ showGroupsView: () => void, showTasksView: () => void }}
 */
export function initMobileNavigation(doc) {
  const appShell = doc.getElementById("app-shell");
  const backBtn = doc.getElementById("menu-toggle-btn");

  if (!appShell || !backBtn) {
    return {
      showGroupsView() {},
      showTasksView() {},
    };
  }

  const showGroupsView = () => {
    appShell.classList.add("mobile-view-groups");
    appShell.classList.remove("mobile-view-tasks");
  };

  const showTasksView = () => {
    appShell.classList.add("mobile-view-tasks");
    appShell.classList.remove("mobile-view-groups");
  };

  backBtn.addEventListener("click", showGroupsView);

  return {
    showGroupsView,
    showTasksView,
  };
}

/**
 * Display a temporary toast notification with an optional action button (e.g. Undo).
 * @param {Document} doc
 * @param {string} message
 * @param {{ isError?: boolean, durationMs?: number, actionLabel?: string, onAction?: () => void }} [options={}]
 */
export function showToast(doc, message, options = {}) {
  const regionEl = doc.getElementById("toast-region");
  if (!regionEl) {
    return;
  }
  const itemEl = doc.createElement("div");
  itemEl.className = options.isError ? "toast-item is-error" : "toast-item";

  const textEl = doc.createElement("span");
  textEl.textContent = message;
  itemEl.appendChild(textEl);

  const durationMs = options.durationMs ?? 4000;
  let dismissed = false;
  const dismiss = () => {
    if (dismissed) {
      return;
    }
    dismissed = true;
    itemEl.remove();
  };

  const timerId = setTimeout(dismiss, durationMs);

  if (options.actionLabel && options.onAction) {
    const actionBtn = doc.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "toast-action-btn";
    actionBtn.textContent = options.actionLabel;
    actionBtn.addEventListener("click", () => {
      clearTimeout(timerId);
      dismiss();
      options.onAction();
    });
    itemEl.appendChild(actionBtn);
  }

  regionEl.appendChild(itemEl);
}

/**
 * Update the header status badge for local-only mode (before Phase 7 sync integration).
 * @param {Document} doc
 * @param {number} dirtyCount
 */
function updateLocalStatusBadge(doc, dirtyCount) {
  const badgeEl = doc.getElementById("sync-status-badge");
  if (!badgeEl) {
    return;
  }
  if (dirtyCount > 0) {
    badgeEl.textContent = `🟡 未同期 (${dirtyCount})`;
  } else {
    badgeEl.textContent = "⚫ オフライン";
  }
}

/**
 * Register the relative Service Worker when running in a secure browser context.
 * @param {Navigator} nav
 */
export async function registerServiceWorker(nav) {
  if (!nav || !("serviceWorker" in nav)) {
    return null;
  }
  try {
    return await nav.serviceWorker.register("./sw.js", { scope: "./" });
  } catch (error) {
    // Keep startup resilient when served from unsupported contexts (e.g. file://).
    console.warn("Service Worker registration skipped:", error);
    return null;
  }
}

/**
 * Initialize the application in a browser environment.
 */
export async function bootApp() {
  if (typeof document === "undefined") {
    return;
  }

  const mobileNav = initMobileNavigation(document);
  const handleError = (error) => {
    console.error("Application error:", error);
    const message = error instanceof Error ? error.message : String(error);
    showToast(document, message, { isError: true });
  };

  try {
    const storageAdapter = await createIndexedDbAdapter();
    const store = createTodoStore(storageAdapter);
    const blobUrlManager = createBlobUrlManager();

    const groupSidebar = initGroupSidebar({
      doc: document,
      store,
      onGroupSelected: () => mobileNav.showTasksView(),
      onError: handleError,
    });
    const taskList = initTaskList({
      doc: document,
      store,
      blobUrlManager,
      showToast: (message, options) => showToast(document, message, options),
      onError: handleError,
    });

    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", () => {
        blobUrlManager.revokeAll();
      });
    }

    store.subscribe((state) => {
      groupSidebar.render(state);
      taskList.render(state);
      updateLocalStatusBadge(document, state.dirtyCount);
    });

    await store.init();
  } catch (error) {
    handleError(error);
  }

  if (typeof window !== "undefined" && typeof navigator !== "undefined") {
    window.addEventListener("load", () => {
      void registerServiceWorker(navigator);
    });
  }
}

void bootApp();
