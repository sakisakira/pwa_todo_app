// Application entry point connecting IndexedDB storage, settings, todoStore, and UI components.

import { createIndexedDbAdapter } from "./storage/db.js";
import { createBlobUrlManager } from "./storage/imagePipeline.js";
import { getPatExpiryNotice, loadGitHubSettings } from "./storage/settings.js";
import { createTodoStore } from "./storage/todoStore.js";
import { initGroupSidebar } from "./ui/groupSidebar.js";
import { initSettingsModal } from "./ui/settingsModal.js";
import { getLocalTodayDateString, initTaskList } from "./ui/taskList.js";

export const APP_VERSION = "0.6.0";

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
 * Manage multiple categorized alert banners without clobbering unrelated notices.
 * @param {Document} doc
 */
function createBannerManager(doc) {
  const regionEl = doc.getElementById("alert-banner-region");
  /** @type {Map<string, { level: "warning" | "error", text: string }>} */
  const banners = new Map();

  function render() {
    if (!regionEl) {
      return;
    }
    if (banners.size === 0) {
      regionEl.hidden = true;
      regionEl.replaceChildren();
      return;
    }

    const fragment = doc.createDocumentFragment();
    for (const banner of banners.values()) {
      const rowEl = doc.createElement("div");
      rowEl.className = banner.level === "error" ? "banner-item is-error" : "banner-item";
      rowEl.textContent = banner.text;
      fragment.appendChild(rowEl);
    }
    regionEl.replaceChildren(fragment);
    regionEl.hidden = false;
  }

  return {
    /**
     * @param {string} key
     * @param {{ level: "warning" | "error", text: string } | null} banner
     */
    set(key, banner) {
      if (!banner) {
        banners.delete(key);
      } else {
        banners.set(key, banner);
      }
      render();
    },
  };
}

/**
 * Update the header status badge for local-only mode (before Phase 7 sync integration).
 * @param {Document} doc
 * @param {number} dirtyCount
 * @param {boolean} hasAuthError
 */
function updateLocalStatusBadge(doc, dirtyCount, hasAuthError) {
  const badgeEl = doc.getElementById("sync-status-badge");
  if (!badgeEl) {
    return;
  }
  if (hasAuthError) {
    badgeEl.textContent = "🔴 要対応";
  } else if (dirtyCount > 0) {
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
    const bannerManager = createBannerManager(document);
    let hasAuthError = false;

    const refreshPatExpiryBanner = (settings) => {
      const notice = getPatExpiryNotice(settings.patExpiresAt, getLocalTodayDateString());
      if (notice) {
        bannerManager.set("pat-expiry", {
          level: notice.level,
          text: `⚠️ ${notice.message}`,
        });
      } else {
        bannerManager.set("pat-expiry", null);
      }
    };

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
      onParseWarningsChange: (warningText) => {
        bannerManager.set(
          "markdown-warnings",
          warningText ? { level: "warning", text: warningText } : null,
        );
      },
      showToast: (message, options) => showToast(document, message, options),
      onError: handleError,
    });

    initSettingsModal({
      doc: document,
      store,
      onSettingsChange: (settings) => {
        refreshPatExpiryBanner(settings);
      },
      onAuthError: (message) => {
        hasAuthError = Boolean(message);
        bannerManager.set("auth-error", message ? { level: "error", text: `🔴 ${message}` } : null);
        updateLocalStatusBadge(document, store.getState().dirtyCount, hasAuthError);
      },
      showToast: (message, options) => showToast(document, message, options),
    });

    refreshPatExpiryBanner(loadGitHubSettings());

    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", () => {
        blobUrlManager.revokeAll();
      });
    }

    store.subscribe((state) => {
      groupSidebar.render(state);
      taskList.render(state);
      updateLocalStatusBadge(document, state.dirtyCount, hasAuthError);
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
