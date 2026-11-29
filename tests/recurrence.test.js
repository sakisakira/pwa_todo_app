// Unit tests for recurrence calculation, month-end clamping, task splitting, and visibility rules.

import assert from "node:assert/strict";
import test from "node:test";

import {
  addDays,
  addMonthsClamped,
  addYearsClamped,
  calculateNextDueDate,
  formatLocalDate,
  formatLocalDateTime,
  isFutureTask,
  isOverdueTask,
  isValidDateString,
  isValidRepeatRule,
  splitRecurringTaskOnComplete,
} from "../html/js/domain/recurrence.js";

test("formatLocalDate and formatLocalDateTime zero-pad local Date fields consistently", () => {
  const sample = new Date(2026, 0, 5, 9, 7); // 2026-01-05 09:07 local time
  assert.equal(formatLocalDate(sample), "2026-01-05");
  assert.equal(formatLocalDateTime(sample), "2026-01-05 09:07");
});

test("isValidDateString validates leap years and rejects nonexistent calendar dates", () => {
  assert.equal(isValidDateString("2024-02-29"), true);
  assert.equal(isValidDateString("2026-02-29"), false);
  assert.equal(isValidDateString("2026-11-31"), false);
  assert.equal(isValidDateString("2026-13-01"), false);
  assert.equal(isValidDateString("2026-1-1"), false);
});

test("addDays handles month/year boundaries cleanly", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2024-02-28", 1), "2024-02-29");
  assert.equal(addDays("2026-02-28", 1), "2026-03-01");
});

test("addMonthsClamped and addYearsClamped clamp month-end dates without overflowing", () => {
  assert.equal(addMonthsClamped("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsClamped("2024-01-31", 1), "2024-02-29");
  assert.equal(addMonthsClamped("2026-03-31", 1), "2026-04-30");
  assert.equal(addMonthsClamped("2026-12-31", 1), "2027-01-31");
  assert.equal(addYearsClamped("2024-02-29", 1), "2025-02-28");
  assert.equal(addYearsClamped("2024-02-29", 4), "2028-02-29");
});

test("isValidRepeatRule accepts specification rules and rejects invalid ones", () => {
  assert.equal(isValidRepeatRule("daily"), true);
  assert.equal(isValidRepeatRule("weekly"), true);
  assert.equal(isValidRepeatRule("monthly"), true);
  assert.equal(isValidRepeatRule("yearly"), true);
  assert.equal(isValidRepeatRule("after-30d"), true);
  assert.equal(isValidRepeatRule("after-0d"), false);
  assert.equal(isValidRepeatRule("every-2w"), false);
});

test("calculateNextDueDate distinguishes schedule-based and completion-based rules", () => {
  // Schedule-based uses current due date even if completed early or late.
  assert.equal(calculateNextDueDate("2026-01-31", "monthly", "2026-02-02"), "2026-02-28");
  assert.equal(calculateNextDueDate("2026-11-28", "weekly", "2026-11-25"), "2026-12-05");
  assert.equal(calculateNextDueDate(null, "daily", "2026-11-28"), "2026-11-29");

  // Completion-based (after-Nd) always calculates from completedDate.
  assert.equal(calculateNextDueDate("2026-12-10", "after-30d", "2026-12-15"), "2027-01-14");
});

test("splitRecurringTaskOnComplete resets subtasks, copies images, and preserves immutability", () => {
  const original = {
    title: "浄水器のフィルター交換",
    completed: false,
    due: "2026-12-10",
    repeat: "after-30d",
    subtasks: [
      { title: "予備フィルターを出す", completed: true },
      { title: "本体を洗う", completed: false },
    ],
    images: [{ alt: "型番メモ", path: "../assets/20261126_a1b2c3.jpg" }],
  };

  const { completedTask, nextTask } = splitRecurringTaskOnComplete(original, "2026-12-12");

  // Completed instance removes repeat token and keeps subtask states.
  assert.equal(completedTask.completed, true);
  assert.equal(completedTask.repeat, null);
  assert.equal(completedTask.due, "2026-12-10");
  assert.equal(completedTask.subtasks[0].completed, true);

  // Next instance advances due date, preserves repeat, resets all subtasks, and clones images.
  assert.ok(nextTask !== null);
  assert.equal(nextTask.completed, false);
  assert.equal(nextTask.due, "2027-01-11");
  assert.equal(nextTask.repeat, "after-30d");
  assert.deepEqual(nextTask.subtasks, [
    { title: "予備フィルターを出す", completed: false },
    { title: "本体を洗う", completed: false },
  ]);
  assert.deepEqual(nextTask.images, [{ alt: "型番メモ", path: "../assets/20261126_a1b2c3.jpg" }]);

  // Ensure original task was not mutated.
  assert.equal(original.completed, false);
  assert.equal(original.repeat, "after-30d");
  assert.notEqual(nextTask.images[0], original.images[0]);
});

test("isFutureTask and isOverdueTask classify task dates accurately", () => {
  const today = "2026-11-28";

  assert.equal(isOverdueTask({ completed: false, due: "2026-11-27" }, today), true);
  assert.equal(isOverdueTask({ completed: false, due: "2026-11-28" }, today), false);
  assert.equal(isOverdueTask({ completed: true, due: "2026-11-20" }, today), false);

  assert.equal(isFutureTask({ completed: false, due: "2026-11-29" }, today, 0), true);
  assert.equal(isFutureTask({ completed: false, due: "2026-11-28" }, today, 0), false);
  assert.equal(isFutureTask({ completed: false, due: "2026-11-30" }, today, 2), false);
  assert.equal(isFutureTask({ completed: false, due: "2026-12-01" }, today, 2), true);
  assert.equal(isFutureTask({ completed: true, due: "2026-12-20" }, today, 0), false);
  assert.equal(isFutureTask({ completed: false, due: null }, today, 0), false);
});

test("splitRecurringTaskOnComplete preserves task notes on both completed and next instances", () => {
  const original = {
    title: "家賃振込",
    completed: false,
    due: "2026-11-29",
    repeat: "monthly",
    note: "振込先: 〇〇銀行 1234567\n名義: タロウ",
    subtasks: [],
    images: [],
  };

  const { completedTask, nextTask } = splitRecurringTaskOnComplete(original, "2026-11-29");
  assert.equal(completedTask.note, original.note);
  assert.ok(nextTask !== null);
  assert.equal(nextTask.note, original.note);
  assert.equal(nextTask.due, "2026-12-29");
});
