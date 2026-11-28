// Application entry point (Phase 1 scaffold).

export const APP_VERSION = "0.1.0";

/**
 * Bind mobile navigation drawer open/close handlers.
 * @param {Document} doc
 */
export function initSidebarDrawer(doc) {
  const toggleBtn = doc.getElementById("menu-toggle-btn");
  const sidebar = doc.getElementById("group-sidebar");
  const backdrop = doc.getElementById("sidebar-backdrop");

  if (!toggleBtn || !sidebar || !backdrop) {
    return;
  }

  const setOpen = (isOpen) => {
    sidebar.classList.toggle("is-open", isOpen);
    backdrop.hidden = !isOpen;
    toggleBtn.setAttribute("aria-expanded", String(isOpen));
  };

  toggleBtn.addEventListener("click", () => {
    setOpen(!sidebar.classList.contains("is-open"));
  });

  backdrop.addEventListener("click", () => {
    setOpen(false);
  });

  doc.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sidebar.classList.contains("is-open")) {
      setOpen(false);
    }
  });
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
 * Initialize the application shell in a browser environment.
 */
export function bootApp() {
  if (typeof document === "undefined") {
    return;
  }
  initSidebarDrawer(document);
  if (typeof window !== "undefined" && typeof navigator !== "undefined") {
    window.addEventListener("load", () => {
      void registerServiceWorker(navigator);
    });
  }
}

bootApp();
