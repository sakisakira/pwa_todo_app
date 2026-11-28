// Unit tests for groups.json domain logic.

import assert from "node:assert/strict";
import test from "node:test";

import {
  allocateGroupEntry,
  buildArchiveFilePath,
  buildTaskFilePath,
  createInitialGroupsData,
  formatGroupId,
  parseGroupId,
  parseGroupsJson,
  sanitizeSlug,
  serializeGroupsJson,
} from "../html/js/domain/groups.js";

test("sanitizeSlug normalizes ASCII slugs and strips non-ASCII characters", () => {
  assert.equal(sanitizeSlug(" Shopping List! "), "shopping_list");
  assert.equal(sanitizeSlug("work-2026"), "work-2026");
  assert.equal(sanitizeSlug("買い物リスト"), "");
  assert.equal(sanitizeSlug("___"), "");
  assert.equal(sanitizeSlug("🛒🎉"), "");
  assert.equal(sanitizeSlug("🛒 shopping 🎉"), "shopping");
  assert.equal(sanitizeSlug("work👨‍👩‍👧‍👦plan"), "work_plan");
});

test("formatGroupId pads to 4 digits and handles optional slugs and 5+ digits", () => {
  assert.equal(formatGroupId(1, "inbox"), "0001_inbox");
  assert.equal(formatGroupId(3), "0003");
  assert.equal(formatGroupId(3, "日本語のみ"), "0003");
  assert.equal(formatGroupId(3, "🛒🎉"), "0003");
  assert.equal(formatGroupId(4, "🛒 shopping 🎉"), "0004_shopping");
  assert.equal(formatGroupId(5, "work👨‍👩‍👧‍👦plan"), "0005_work_plan");
  assert.equal(formatGroupId(10000, "big"), "10000_big");
  assert.throws(() => formatGroupId(0), RangeError);
});

test("parseGroupId parses 3-digit, 4-digit, and 5-digit IDs consistently", () => {
  assert.deepEqual(parseGroupId("0001_inbox"), { number: 1, slug: "inbox" });
  assert.deepEqual(parseGroupId("001_legacy"), { number: 1, slug: "legacy" });
  assert.deepEqual(parseGroupId("0003"), { number: 3, slug: "" });
  assert.deepEqual(parseGroupId("10005_work_notes"), { number: 10005, slug: "work_notes" });
  assert.equal(parseGroupId("invalid"), null);
});

test("allocateGroupEntry and path helpers generate repository-relative paths", () => {
  const allocated = allocateGroupEntry(4, "週末の予定", "");
  assert.deepEqual(allocated, {
    entry: {
      id: "0004",
      name: "週末の予定",
      file: "tasks/0004.md",
    },
    nextId: 5,
  });
  assert.equal(buildTaskFilePath("0002_shopping"), "tasks/0002_shopping.md");
  assert.equal(buildArchiveFilePath("0002_shopping", 2026), "archive/0002_shopping_2026.md");
});

test("createInitialGroupsData and serializeGroupsJson produce 2-space indented JSON with trailing newline", () => {
  const initial = createInitialGroupsData();
  assert.deepEqual(initial, {
    nextId: 2,
    groups: [
      {
        id: "0001_inbox",
        name: "インボックス",
        file: "tasks/0001_inbox.md",
      },
    ],
  });

  const serialized = serializeGroupsJson(initial);
  assert.equal(
    serialized,
    '{\n  "nextId": 2,\n  "groups": [\n    {\n      "id": "0001_inbox",\n      "name": "インボックス",\n      "file": "tasks/0001_inbox.md"\n    }\n  ]\n}\n',
  );

  const parsed = parseGroupsJson(serialized);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.data, initial);
  }
});

test("parseGroupsJson detects JSON syntax errors such as trailing commas", () => {
  const invalidJson = '{\n  "nextId": 2,\n  "groups": [],\n}';
  const result = parseGroupsJson(invalidJson);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.kind, "syntax");
    assert.ok(result.message.length > 0);
  }
});

test("parseGroupsJson detects schema violations (invalid nextId, missing fields, duplicate ids)", () => {
  const badNextId = parseGroupsJson(JSON.stringify({ nextId: 0, groups: [] }));
  assert.equal(badNextId.ok, false);
  if (!badNextId.ok) {
    assert.equal(badNextId.kind, "schema");
  }

  const missingField = parseGroupsJson(
    JSON.stringify({
      nextId: 2,
      groups: [{ id: "0001_inbox", name: "インボックス" }],
    }),
  );
  assert.equal(missingField.ok, false);
  if (!missingField.ok) {
    assert.equal(missingField.kind, "schema");
  }

  const duplicateId = parseGroupsJson(
    JSON.stringify({
      nextId: 3,
      groups: [
        { id: "0001_inbox", name: "A", file: "tasks/0001_inbox.md" },
        { id: "0001_inbox", name: "B", file: "tasks/0001_inbox.md" },
      ],
    }),
  );
  assert.equal(duplicateId.ok, false);
  if (!duplicateId.ok) {
    assert.equal(duplicateId.kind, "schema");
    assert.match(duplicateId.message, /Duplicate group id/);
  }
});
