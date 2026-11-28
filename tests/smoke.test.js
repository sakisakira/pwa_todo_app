// Phase 1 smoke tests: ESM loading, CSP policy, relative paths, and manifest validity.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

import { APP_VERSION } from "../html/js/main.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlDir = path.resolve(__dirname, "../html");

test("main.js exports a valid semantic version string via ESM", () => {
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
});

test("index.html declares strict CSP without external CDN dependencies", async () => {
  const html = await readFile(path.join(htmlDir, "index.html"), "utf8");

  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /default-src 'self'/);
  assert.match(html, /script-src 'self'/);
  assert.match(html, /style-src 'self'/);
  assert.match(html, /connect-src 'self' https:\/\/api\.github\.com/);
  assert.match(html, /img-src 'self' blob: data:/);

  // Ensure no external stylesheet or script URLs are loaded.
  assert.doesNotMatch(html, /<(?:script|link)\b[^>]*(?:src|href)="https?:\/\//i);

  // Ensure local asset references use relative paths for subdirectory portability.
  assert.match(html, /href="\.\/manifest\.webmanifest"/);
  assert.match(html, /href="\.\/css\/reset\.css"/);
  assert.match(html, /href="\.\/css\/app\.css"/);
  assert.match(html, /src="\.\/js\/main\.js"/);

  // Ensure standard mobile-web-app-capable meta tag is present alongside iOS tag.
  assert.match(html, /<meta name="mobile-web-app-capable" content="yes">/);
});

test("manifest.webmanifest is valid JSON using relative paths", async () => {
  const raw = await readFile(path.join(htmlDir, "manifest.webmanifest"), "utf8");
  const manifest = JSON.parse(raw);

  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.start_url.startsWith("./"));
  assert.ok(manifest.scope.startsWith("./"));
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
  assert.ok(manifest.icons[0].src.startsWith("./"));
});
