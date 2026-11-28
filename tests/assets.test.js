// Unit tests for asset filename generation, scaling math, cache GC, and Blob URL lifecycle.

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAssetMarkdownPath,
  calculateScaledDimensions,
  extractFilenameFromAssetPath,
  findGarbageCollectibleAssets,
  generateAssetFilename,
  sanitizeImageAlt,
} from "../html/js/domain/assets.js";
import { createBlobUrlManager } from "../html/js/storage/imagePipeline.js";

test("generateAssetFilename formats YYYYMMDD_<6 alnum>.jpg deterministically when randomFn is given", () => {
  const filename = generateAssetFilename("2026-11-28", () => 0);
  assert.equal(filename, "20261128_aaaaaa.jpg");

  const randomFilename = generateAssetFilename("2026-11-28");
  assert.match(randomFilename, /^20261128_[a-z0-9]{6}\.jpg$/);
});

test("asset path helpers and sanitizeImageAlt normalize paths and Markdown-safe alt text", () => {
  assert.equal(buildAssetMarkdownPath("20261128_a1b2c3.jpg"), "../assets/20261128_a1b2c3.jpg");
  assert.equal(extractFilenameFromAssetPath("../assets/20261128_a1b2c3.jpg"), "20261128_a1b2c3.jpg");
  assert.equal(extractFilenameFromAssetPath("https://example.com/a.jpg"), null);

  assert.equal(sanitizeImageAlt("receipt_[2026].png"), "receipt_ 2026");
  assert.equal(sanitizeImageAlt(".png"), "添付画像");
});

test("calculateScaledDimensions caps the long edge without upscaling small images", () => {
  assert.deepEqual(calculateScaledDimensions(2400, 1200, 1200), { width: 1200, height: 600 });
  assert.deepEqual(calculateScaledDimensions(1000, 2000, 1200), { width: 600, height: 1200 });
  assert.deepEqual(calculateScaledDimensions(800, 600, 1200), { width: 800, height: 600 });
  assert.throws(() => calculateScaledDimensions(0, 100), RangeError);
});

test("findGarbageCollectibleAssets selects only uploaded assets unreferenced by active Markdown", () => {
  const assets = [
    { filename: "keep_referenced.jpg", uploaded: true },
    { filename: "keep_unuploaded.jpg", uploaded: false },
    { filename: "delete_orphan.jpg", uploaded: true },
  ];
  const activeMarkdowns = [
    "# 買い物\n\n- [ ] タスク\n  - ![写真](../assets/keep_referenced.jpg)\n",
  ];

  const removable = findGarbageCollectibleAssets(assets, activeMarkdowns);
  assert.deepEqual(removable, ["delete_orphan.jpg"]);
});

test("createBlobUrlManager reuses active URLs and revokes unused or all URLs deterministically", () => {
  let seq = 0;
  /** @type {string[]} */
  const revoked = [];
  const mockUrlApi = {
    createObjectURL: () => `blob:mock/${++seq}`,
    revokeObjectURL: (url) => {
      revoked.push(url);
    },
  };

  const manager = createBlobUrlManager(mockUrlApi);
  const blobA = new Blob(["a"], { type: "image/jpeg" });
  const blobB = new Blob(["b"], { type: "image/jpeg" });

  const urlA1 = manager.getUrl("a.jpg", blobA);
  const urlA2 = manager.getUrl("a.jpg", blobA);
  const urlB = manager.getUrl("b.jpg", blobB);

  assert.equal(urlA1, urlA2);
  assert.equal(manager.size(), 2);

  // Retain only b.jpg -> a.jpg must be revoked immediately.
  const revokedCount = manager.retainOnly(["b.jpg"]);
  assert.equal(revokedCount, 1);
  assert.deepEqual(revoked, [urlA1]);
  assert.equal(manager.size(), 1);

  // Revoke all remaining URLs on pagehide.
  assert.equal(manager.revokeAll(), 1);
  assert.deepEqual(revoked, [urlA1, urlB]);
  assert.equal(manager.size(), 0);
});
