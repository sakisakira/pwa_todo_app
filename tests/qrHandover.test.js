// Phase 9 tests: handover payload validation and vendored paulmillr/qr encode -> RGBA -> decode round-trip.

import assert from "node:assert/strict";
import test from "node:test";

import {
  HANDOVER_SCHEMA_VERSION,
  parseHandoverPayload,
  serializeHandoverPayload,
} from "../html/js/domain/handover.js";
import {
  decodeQrFromRgba,
  encodeHandoverQrMatrix,
  rasterizeQrMatrixToRgba,
} from "../html/js/ui/qrHandoverModal.js";

const SAMPLE_REALISTIC_PAT =
  "dummy_pat_11AAABBB0123456789abcd_EFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz12345";

test("serializeHandoverPayload and parseHandoverPayload round-trip valid settings cleanly", () => {
  const withExpiry = serializeHandoverPayload({
    owner: "  example-user ",
    repo: "my-todo-data",
    branch: "main",
    pat: SAMPLE_REALISTIC_PAT,
    patExpiresAt: "2027-02-28",
  });
  assert.equal(withExpiry.ok, true);
  if (!withExpiry.ok) {
    return;
  }

  const parsedObj = JSON.parse(withExpiry.json);
  assert.equal(parsedObj.v, HANDOVER_SCHEMA_VERSION);
  assert.equal(parsedObj.owner, "example-user");
  assert.equal(parsedObj.patExpiresAt, "2027-02-28");

  const parsed = parseHandoverPayload(withExpiry.json);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.settings, {
      owner: "example-user",
      repo: "my-todo-data",
      branch: "main",
      pat: SAMPLE_REALISTIC_PAT,
      patExpiresAt: "2027-02-28",
    });
  }

  // Optional patExpiresAt is omitted when empty and normalized back to "".
  const withoutExpiry = serializeHandoverPayload({
    owner: "example-user",
    repo: "todo-data",
    branch: "main",
    pat: SAMPLE_REALISTIC_PAT,
    patExpiresAt: "",
  });
  assert.equal(withoutExpiry.ok, true);
  if (withoutExpiry.ok) {
    assert.equal("patExpiresAt" in JSON.parse(withoutExpiry.json), false);
    const parsedNoExp = parseHandoverPayload(withoutExpiry.json);
    assert.equal(parsedNoExp.ok, true);
    if (parsedNoExp.ok) {
      assert.equal(parsedNoExp.settings.patExpiresAt, "");
    }
  }

  // Manual JSON paste without `v` field is also accepted when valid.
  const manualNoVersion = parseHandoverPayload(
    JSON.stringify({
      owner: "example-user",
      repo: "todo-data",
      branch: "main",
      pat: "github_pat_manual_test",
    }),
  );
  assert.equal(manualNoVersion.ok, true);
});

test("parseHandoverPayload rejects invalid JSON, wrong schema versions, and malformed fields", () => {
  assert.equal(parseHandoverPayload("").ok, false);
  assert.equal(parseHandoverPayload("https://example.com").ok, false);
  assert.equal(parseHandoverPayload("[]").ok, false);
  assert.equal(
    parseHandoverPayload(
      JSON.stringify({
        v: 99,
        owner: "example-user",
        repo: "todo-data",
        branch: "main",
        pat: "github_pat_test",
      }),
    ).ok,
    false,
  );
  assert.equal(
    parseHandoverPayload(
      JSON.stringify({
        v: 1,
        owner: "example-user/bad",
        repo: "todo-data",
        branch: "main",
        pat: "github_pat_test",
      }),
    ).ok,
    false,
  );
  assert.equal(
    parseHandoverPayload(
      JSON.stringify({
        v: 1,
        owner: "example-user",
        repo: "todo-data",
        branch: "main",
        pat: "github_pat with spaces",
      }),
    ).ok,
    false,
  );
  assert.equal(
    parseHandoverPayload(
      JSON.stringify({
        v: 1,
        owner: "example-user",
        repo: "todo-data",
        branch: "main",
        pat: "github_pat_test",
        patExpiresAt: "2027-02-30",
      }),
    ).ok,
    false,
  );
});

test("vendored paulmillr/qr encodes realistic PAT handover JSON and decodes it back from RGBA pixels", () => {
  const input = {
    owner: "example-user",
    repo: "my-todo-data",
    branch: "main",
    pat: SAMPLE_REALISTIC_PAT,
    patExpiresAt: "2027-05-01",
  };

  const serialized = serializeHandoverPayload(input);
  assert.equal(serialized.ok, true);
  if (!serialized.ok) {
    return;
  }

  const matrix = encodeHandoverQrMatrix(serialized.json);
  assert.ok(Array.isArray(matrix) && matrix.length >= 29);
  assert.equal(matrix.length, matrix[0].length);

  const rgba = rasterizeQrMatrixToRgba(matrix, 6);
  const decodedText = decodeQrFromRgba(rgba);
  assert.equal(decodedText, serialized.json);

  const parsed = parseHandoverPayload(decodedText ?? "");
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.settings, input);
  }
});

test("decodeQrFromRgba returns null safely when an image frame contains no QR code", () => {
  const width = 120;
  const height = 120;
  const blank = new Uint8ClampedArray(width * height * 4).fill(255);
  assert.equal(decodeQrFromRgba({ width, height, data: blank }), null);
});
