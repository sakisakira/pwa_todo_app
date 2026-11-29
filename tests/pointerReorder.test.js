// Unit tests for Pointer Events reorder drop target computation.

import assert from "node:assert/strict";
import test from "node:test";

import { computeDropTargetIndex } from "../html/js/ui/pointerReorder.js";

const THREE_ROWS = [
  { top: 0, bottom: 40 }, // mid = 20
  { top: 40, bottom: 80 }, // mid = 60
  { top: 80, bottom: 120 }, // mid = 100
];

test("computeDropTargetIndex calculates downward drag targets and after-indicators accurately", () => {
  // Dragging index 0 within its own slot or immediately below mid[0] is a no-op.
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, 10, 0), {
    toIndex: 0,
    indicatorIndex: -1,
    indicatorPosition: null,
  });
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, 55, 0), {
    toIndex: 0,
    indicatorIndex: -1,
    indicatorPosition: null,
  });

  // Crossing mid[1] (60) moves index 0 after index 1 -> toIndex = 1.
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, 70, 0), {
    toIndex: 1,
    indicatorIndex: 1,
    indicatorPosition: "after",
  });

  // Crossing mid[2] (100) moves index 0 to the end -> toIndex = 2.
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, 115, 0), {
    toIndex: 2,
    indicatorIndex: 2,
    indicatorPosition: "after",
  });
});

test("computeDropTargetIndex calculates upward drag targets and before-indicators accurately", () => {
  // Dragging index 2 within its own slot or just above mid[2] is a no-op.
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, 110, 2), {
    toIndex: 2,
    indicatorIndex: -1,
    indicatorPosition: null,
  });
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, 90, 2), {
    toIndex: 2,
    indicatorIndex: -1,
    indicatorPosition: null,
  });

  // Moving above mid[1] (60) places index 2 before index 1 -> toIndex = 1.
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, 50, 2), {
    toIndex: 1,
    indicatorIndex: 1,
    indicatorPosition: "before",
  });

  // Moving above mid[0] (20) places index 2 at the very top -> toIndex = 0.
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, 5, 2), {
    toIndex: 0,
    indicatorIndex: 0,
    indicatorPosition: "before",
  });
});

test("computeDropTargetIndex handles single-item, empty, and out-of-range inputs safely", () => {
  assert.deepEqual(computeDropTargetIndex([], 50, 0), {
    toIndex: 0,
    indicatorIndex: -1,
    indicatorPosition: null,
  });
  assert.deepEqual(computeDropTargetIndex([{ top: 0, bottom: 40 }], 50, 0), {
    toIndex: 0,
    indicatorIndex: -1,
    indicatorPosition: null,
  });
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, Number.NaN, 1), {
    toIndex: 1,
    indicatorIndex: -1,
    indicatorPosition: null,
  });
  assert.deepEqual(computeDropTargetIndex(THREE_ROWS, 50, 99), {
    toIndex: 99,
    indicatorIndex: -1,
    indicatorPosition: null,
  });
});
