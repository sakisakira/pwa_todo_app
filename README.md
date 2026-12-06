# Local-First ToDo PWA (GitHub Sync)

**Language:** **English** | [日本語](README_ja.md)

A personal, long-term **Local-First ToDo Progressive Web App (PWA)** that syncs directly with your own **private GitHub repository**.  
All tasks are stored as human-readable **Markdown + `groups.json`**, and attached photos are stored as lightweight **JPEGs** inside your own private repo.

No custom backend server, no third-party database, and no vendor lock-in. The app itself is built with **zero build step, zero npm dependencies, and zero external CDN calls** using vanilla JavaScript (ES Modules), HTML, and CSS — simply host the `html/` folder on GitHub Pages (or any static server) to use it on desktop and mobile (iOS / Android PWA).

> **Note:** The app UI and detailed design documents under `docs/` are currently written in Japanese. Multi-language support (i18n) is planned for the future, though it may take some time. Because the app is a small, zero-build vanilla HTML/JS codebase under `html/`, feel free to fork this repository and translate the UI into your preferred language in the meantime!

---

## Key Features

- **No Vendor Lock-In (Plain-Text Storage)**
  - Every task list is stored as clean Markdown and JPEG files in your own private GitHub repository. Even without the app, you can read and edit your data directly in any text editor or on GitHub.
- **True Offline-First (IndexedDB + Service Worker)**
  - The Service Worker precaches all app shell assets atomically by version, letting you launch, browse, edit tasks, attach photos, and archive completed items offline.
  - Remote images referenced by active tasks are automatically precached into IndexedDB during online sync, so photos attached on desktop remain viewable offline on mobile.
- **Safe Bidirectional GitHub Sync**
  - Low-bandwidth change detection via `Git Trees API` + `ETag` (`304 Not Modified`).
  - Single-flight mutex and strict sequential push order (`assets` → `tasks` → `groups.json` → yearly `archive`).
  - Compare-And-Swap (CAS) write guards prevent rapid mid-sync edits from being overwritten.
  - Non-destructive conflict merge (`## ⚠️ 競合した変更` — "Conflicted Changes" warning section with a one-click resolve action) so offline edits across multiple devices are never lost.
  - Safe fallback & recovery UI if `groups.json` is accidentally broken by manual editing, keeping your local IndexedDB cache intact.
- **Everyday Task Management**
  - Group management (create, rename, reorder, and move tasks across groups).
  - Subtasks and multiline task notes (`> ` syntax with collapsible toggle).
  - Recurring tasks (`daily`, `weekly`, `monthly`, `yearly`, `after-Nd` with month-end clamping, instant split on completion + 5-second Undo) and future-task folding with configurable lookahead days.
  - Client-side JPEG image compression, collapsible image badge (`🖼 画像 (N)` — "Images"), full preview modal, and automatic local IndexedDB cache garbage collection.
  - Yearly archiving of completed tasks (`archive/{groupId}_{year}.md`).
- **Mobile PWA Polish & In-App QR Handover**
  - Two-pane layout on desktop; full-screen two-view navigation (groups / tasks) on mobile (`<= 768px`).
  - Touch-friendly `≡` handle reordering (Pointer Events), sticky single-line bottom input bar with collapsible `📅` due picker, compact `…` action menu, and iOS Safe Area support.
  - **In-browser QR code generation & in-app camera QR scanner** (zero external APIs) to work around iOS Safari's storage isolation between Safari and Home Screen PWAs.
- **Microsoft To Do Migration CLI Included**
  - Convert and import your existing Microsoft To Do lists, tasks, subtasks, due dates, recurrences, notes, and attachments with [tools/ms-todo-migrate/](tools/ms-todo-migrate/README.md).

---

## Quick Start

The app frontend (static files) and your personal data (private GitHub repository) are completely separated. Follow these 5 steps to get started:

### Step 1: Host the App (Choose One)

#### Option A: Fork & Auto-Deploy with GitHub Pages (Recommended)
1. **Fork** this repository to your GitHub account.
2. Open **Settings → Pages** in your fork and set **Build and deployment → Source** to **`GitHub Actions`** (no need to click **Configure** on `Static HTML` or other suggested templates — `.github/workflows/pages.yml` is already included).
3. Open the **top `Actions` tab** of your repository (not `Actions` in the left Settings sidebar; on a fresh fork, click the button to enable workflows first), select **`Deploy PWA to GitHub Pages`** in the left list, and click **`Run workflow`** (or push a change under `html/`). Your app will be live at `https://<your-username>.github.io/<repo-name>/`.

#### Option B: Copy `html/` to Any Existing Static Host / Subdirectory
- Copy the contents of `html/` (`index.html`, `sw.js`, `manifest.webmanifest`, `css/`, `js/`, `icons/`) to your static server or GitHub Pages subdirectory (e.g., `/todo/`).
- All asset and Service Worker paths are relative (`./`), so no path rewriting is required.

#### Option C: Run Locally
```bash
# Serve the html/ directory with any static HTTP server
python -m http.server 8000 -d html
# Open http://localhost:8000 in your browser
```
`localhost` is treated as a secure context, so Service Worker caching and offline behavior can be tested locally.

---

### Step 2: Create a Private Data Repository

1. Create a dedicated new GitHub repository for your task data (e.g., `my-todo-data`).
2. Set its visibility to **`Private`**.
3. Leave it **empty** (no README or `.gitignore` needed — the app will initialize it automatically on first connection).

---

### Step 3: Create a Least-Privilege Fine-Grained PAT

1. Go to GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens** and click **Generate new token**.
2. Configure the minimum required scope:
   - **Expiration**: Choose any duration (e.g., 90 days – 1 year).
   - **Repository access**: Select **`Only select repositories`** and pick **only** your private data repository from Step 2.
   - **Repository permissions**: Set **`Contents`** to **`Read and write`** (leave all other permissions as `No access`).
3. Copy the generated `github_pat_...` token.

> **Security note:** Your PAT is stored only in your browser's `localStorage`, and a strict Content Security Policy restricts network requests exclusively to `https://api.github.com`. If you also enter your PAT expiration date in Settings, the app shows a reminder banner starting 7 days before expiry.

---

### Step 4: Configure & Initialize the App

1. Open your deployed app URL in a desktop browser and click **`⚙` (Settings)** in the top-right corner.
2. Fill in:
   - **Owner**: Your GitHub username
   - **Repository**: Your private data repository name from Step 2
   - **Branch**: `main` (or your default branch)
   - **Fine-grained PAT**: The token from Step 3
   - **PAT Expiration Date (optional)**: Enables the 7-day renewal notice
3. Click **`保存して接続確認`** (Save & Test Connection). If the repository is empty, confirm the initialization dialog to automatically create `tasks/0001_inbox.md` and `groups.json`.

---

### Step 5: Install as a Mobile PWA & Hand Over Settings via QR

1. Open your app URL on your phone (**Safari** on iOS, **Chrome** on Android).
2. Choose **Add to Home Screen** and launch the app from your Home Screen icon.
   - Because this is a PWA, launching from the Home Screen opens it in a standalone full-screen window without browser toolbars — looking and feeling like a native app (on desktop Chrome/Edge, you can also install it as a standalone app from the address bar).
3. On desktop, open **`⚙`** (Settings) and click **`スマホ連携用 QR コードを表示`** (Show QR Code for Mobile).
4. On your mobile PWA, open **`⚙`** (Settings) → **`QR スキャン / JSON 取り込み`** (QR Scan / JSON Import) → **`カメラを起動してスキャン`** (Start Camera) and scan the QR code on your desktop screen.
   - Manual JSON copy/paste import is also available if camera access is unavailable.
   - **Caution:** The QR code contains your PAT. Do not save screenshots or share it with others.

---

## Data Format Overview

Your private data repository uses the following plain-text layout:

```text
my-todo-data/
├── groups.json                    # Group list, ordering, and ID counter
├── tasks/
│   ├── 0001_inbox.md              # Active tasks per group
│   └── 0002_shopping.md
├── archive/
│   └── 0001_inbox_2026.md         # Yearly archive of completed tasks
└── assets/
    └── 20261205_a1b2c3.jpg        # Compressed JPEG image attachments
```

Example `tasks/0002_shopping.md`:

```markdown
# Shopping

- [ ] Buy milk `due:2026-12-10` `repeat:weekly`
  > Low-fat carton from the usual store
  - [ ] Check expiration date
  - ![Package photo](../assets/20261205_a1b2c3.jpg)
- [x] Restock detergent `done:2026-12-05`
```

> **Viewing or restoring archived tasks:** Archived tasks are moved into `archive/{groupId}_{year}.md` and are intentionally kept out of the app UI so daily lists stay fast and clean. Because everything is plain Markdown stored in Git, you can browse past tasks directly on GitHub (or in a local clone), and restore any task simply by copying its Markdown block back into `tasks/{groupId}.md` — the app will pick it up on the next sync.

For the full grammar and synchronization specification, see [docs/spec_v_2_5.md](docs/spec_v_2_5.md) (Japanese).

---

## Migrating from Microsoft To Do

An offline-friendly Node.js CLI migration utility is included under [tools/ms-todo-migrate/](tools/ms-todo-migrate/README.md) to export and convert Microsoft To Do lists, tasks, checklists, due dates, recurrences, notes, and attachments into this app's format.

---

## Repository Structure & Tests

```text
.
├── .github/workflows/pages.yml  # GitHub Actions workflow to deploy html/ to GitHub Pages
├── html/                        # Self-contained static PWA assets (zero-build, relative paths)
│   ├── index.html               # Strict CSP & PWA metadata
│   ├── manifest.webmanifest     # Web App Manifest
│   ├── sw.js                    # Versioned precache Service Worker
│   ├── icons/                   # SVG & PNG icons (180 / 192 / 512px)
│   ├── css/                     # Reset & responsive styles
│   └── js/
│       ├── main.js              # Entry point
│       ├── domain/              # Pure logic (Markdown / groups / recurrence / merge / assets / handover)
│       ├── storage/             # IndexedDB / todoStore / settings / JPEG compression pipeline
│       ├── sync/                # GitHub REST client / bootstrap / syncEngine / syncScheduler
│       ├── ui/                  # Sidebar / task list / pointer reorder / settings / fallback / QR handover
│       └── vendor/qr/           # Vendored QR library (paulmillr/qr 0.7.2, MIT)
├── tools/ms-todo-migrate/       # Microsoft To Do migration CLI (Node.js built-ins only)
├── tests/                       # Unit & integration tests using Node.js built-in node:test
├── docs/                        # Spec (spec_v_2_5.md), phase plans, walkthroughs, and review logs
├── LICENSE                      # MIT License
├── README.md                    # English README
├── README_ja.md                 # Japanese README
└── package.json                 # Test script only (zero dependencies)
```

### Running Tests

Requires Node.js 20+ (no `npm install` needed):

```bash
npm test
```

---

## Documentation & Development History

This project was developed iteratively using a specification-driven workflow. The full documentation set is included in the repository (in Japanese):

- Specification: [docs/spec_v_2_5.md](docs/spec_v_2_5.md)
- Implementation Plans: [docs/plans/](docs/plans/)
- Implementation Walkthroughs: [docs/walkthroughs/](docs/walkthroughs/)
- Code Review & Design Change Logs: [docs/review_histories/](docs/review_histories/)
- Future Ideas: [FUTURE_PLANS.md](FUTURE_PLANS.md)

---

## License & Third-Party Attribution

- Released under the [MIT License](LICENSE) (Copyright (c) 2026 SAkira).
- Vendored third-party library:
  - [`qr`](https://github.com/paulmillr/qr) (`paulmillr/qr` v0.7.2, MIT License) — bundled for in-browser QR encoding and decoding without external APIs. See [html/js/vendor/qr/README.md](html/js/vendor/qr/README.md) and [html/js/vendor/qr/LICENSE](html/js/vendor/qr/LICENSE) for provenance and license details.
