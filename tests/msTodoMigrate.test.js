// Unit tests for tools/ms-todo-migrate/converter.js.

import assert from "node:assert/strict";
import test from "node:test";

import { parseGroupsJson } from "../html/js/domain/groups.js";
import { parseTaskDocument } from "../html/js/domain/markdown.js";
import {
  convertGraphDateToLocalDate,
  convertMsTodoDump,
  extractNoteText,
  mapGraphRecurrence,
} from "../tools/ms-todo-migrate/converter.js";

test("convertGraphDateToLocalDate converts UTC midnight-shifted due dates accurately to Asia/Tokyo", () => {
  // 2026-11-28 15:00:00 UTC == 2026-11-29 00:00:00 JST
  assert.equal(
    convertGraphDateToLocalDate(
      { dateTime: "2026-11-28T15:00:00.0000000", timeZone: "UTC" },
      "Asia/Tokyo",
    ),
    "2026-11-29",
  );
  // Already in a non-UTC local time zone without offset -> preserve date directly
  assert.equal(
    convertGraphDateToLocalDate(
      { dateTime: "2026-11-29T00:00:00.0000000", timeZone: "Tokyo Standard Time" },
      "Asia/Tokyo",
    ),
    "2026-11-29",
  );
  assert.equal(convertGraphDateToLocalDate(null), null);
});

test("mapGraphRecurrence maps supported patterns and reports unsupported ones", () => {
  assert.deepEqual(mapGraphRecurrence({ pattern: { type: "daily", interval: 1 } }), {
    repeat: "daily",
    unsupportedReason: null,
  });
  assert.deepEqual(
    mapGraphRecurrence({ pattern: { type: "weekly", interval: 1, daysOfWeek: ["monday"] } }),
    { repeat: "weekly", unsupportedReason: null },
  );
  assert.deepEqual(mapGraphRecurrence({ pattern: { type: "absoluteMonthly", interval: 1 } }), {
    repeat: "monthly",
    unsupportedReason: null,
  });
  assert.deepEqual(mapGraphRecurrence({ pattern: { type: "absoluteYearly", interval: 1 } }), {
    repeat: "yearly",
    unsupportedReason: null,
  });

  const biweekly = mapGraphRecurrence({ pattern: { type: "weekly", interval: 2 } });
  assert.equal(biweekly.repeat, null);
  assert.match(biweekly.unsupportedReason ?? "", /weekly \(interval=2\)/);

  const multiDay = mapGraphRecurrence({
    pattern: { type: "weekly", interval: 1, daysOfWeek: ["monday", "thursday"] },
  });
  assert.equal(multiDay.repeat, null);
  assert.match(multiDay.unsupportedReason ?? "", /monday,thursday/);
});

test("extractNoteText converts HTML body content into readable plain text", () => {
  assert.equal(
    extractNoteText({
      contentType: "html",
      content: "<div><p>メモ1行目<br>メモ2行目 &amp; 補足</p></div>",
    }),
    "メモ1行目\nメモ2行目 & 補足",
  );
  assert.equal(extractNoteText({ contentType: "text", content: "   " }), "");
});

test("convertMsTodoDump produces spec v2.4 compliant groups.json, Markdown, yearly archives, assets, and report", () => {
  const sampleDump = {
    lists: [
      {
        id: "list-shopping",
        displayName: "Shopping 買い物",
        wellknownListName: "none",
        tasks: [
          {
            id: "t-shop-1",
            title: "買い物",
            status: "notStarted",
            dueDateTime: { dateTime: "2026-11-28T15:00:00.0000000", timeZone: "UTC" },
            recurrence: { pattern: { type: "weekly", interval: 1 } },
            body: { contentType: "text", content: "特売日をチェック" },
            createdDateTime: "2026-11-29T01:00:00Z",
            checklistItems: [
              { displayName: "卵🥚", isChecked: false },
              { displayName: "ヨーグルト🍦", isChecked: true },
              { displayName: "チンゲン菜🥬", isChecked: true },
            ],
            attachments: [
              {
                name: "receipt.jpg",
                contentType: "image/jpeg",
                contentBytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64"),
              },
              {
                name: "memo.png",
                contentType: "image/png",
                contentBytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64"),
              },
            ],
          },
          {
            id: "t-shop-2",
            title: "昨年買った備品",
            status: "completed",
            completedDateTime: { dateTime: "2025-12-31T14:00:00.0000000", timeZone: "UTC" },
            checklistItems: [],
            attachments: [],
          },
        ],
      },
      {
        id: "list-default",
        displayName: "タスク",
        wellknownListName: "defaultList",
        tasks: [
          {
            id: "t-inbox-1",
            title: "隔週のゴミ出し",
            status: "notStarted",
            recurrence: { pattern: { type: "weekly", interval: 2 } },
            checklistItems: [],
            attachments: [],
          },
        ],
      },
    ],
  };

  let randTick = 0;
  const result = convertMsTodoDump(sampleDump, {
    timeZone: "Asia/Tokyo",
    todayDate: "2026-11-29",
    randomFn: () => {
      randTick += 1;
      return (randTick % 10) / 10;
    },
  });

  // groups.json validates cleanly with the app's strict parser and puts defaultList at 0001_inbox.
  const parsedGroups = parseGroupsJson(result.groupsJsonText);
  assert.equal(parsedGroups.ok, true);
  if (parsedGroups.ok) {
    assert.equal(parsedGroups.data.nextId, 3);
    assert.deepEqual(
      parsedGroups.data.groups.map((g) => g.id),
      ["0001_inbox", "0002_shopping"],
    );
  }

  // Every generated tasks/*.md parses with zero warnings in the app's strict Markdown parser.
  assert.equal(result.taskFiles.length, 2);
  for (const tf of result.taskFiles) {
    const parsedDoc = parseTaskDocument(tf.content);
    assert.equal(parsedDoc.warnings.length, 0, `Unexpected parse warnings in ${tf.path}`);
  }

  const shoppingMd = result.taskFiles.find((f) => f.path === "tasks/0002_shopping.md")?.content ?? "";
  assert.match(shoppingMd, /- \[ \] 買い物 `due:2026-11-29` `repeat:weekly`/);
  assert.match(shoppingMd, /  > 特売日をチェック/);
  assert.match(shoppingMd, /  - \[ \] 卵🥚/);
  assert.match(shoppingMd, /  - \[x\] ヨーグルト🍦/);
  assert.match(shoppingMd, /  - !\[receipt\]\(\.\.\/assets\/20261129_[a-z0-9]{6}\.jpg\)/);
  assert.doesNotMatch(shoppingMd, /昨年買った備品/);

  // Completed task was routed to archive/0002_shopping_2025.md (2025-12-31 23:00 JST).
  assert.equal(result.archiveFiles.length, 1);
  assert.equal(result.archiveFiles[0].path, "archive/0002_shopping_2025.md");
  assert.match(result.archiveFiles[0].content, /- \[x\] 昨年買った備品/);

  // JPEG goes to assets/, PNG goes to attachments_unconverted/, notes are migrated directly into Markdown.
  assert.equal(result.assetFiles.length, 1);
  assert.equal(result.unconvertedAttachments.length, 1);
  assert.equal(result.stats.noteCount, 1);
  assert.match(result.reportMarkdown, /移行したタスクメモ数.*: 1/);
  assert.match(result.reportMarkdown, /隔週のゴミ出し/);
  assert.match(result.reportMarkdown, /memo\.png/);

  // With keepCompleted: true, completed tasks stay in tasks/*.md and no archive files are created.
  const keepRes = convertMsTodoDump(sampleDump, { keepCompleted: true });
  assert.equal(keepRes.archiveFiles.length, 0);
  const keptMd = keepRes.taskFiles.find((f) => f.path === "tasks/0002_shopping.md")?.content ?? "";
  assert.match(keptMd, /- \[x\] 昨年買った備品/);
});
