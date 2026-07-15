import assert from "node:assert/strict";
import test from "node:test";

import {
  formatLocalTime,
  normalizeShanghaiTimestamp,
  normalizeUtcTimestamp,
  parseUtcTimestamp,
} from "../src/lib/utils";

test("normalizes legacy UTC and Shanghai timestamps without an eight-hour shift", () => {
  assert.equal(
    parseUtcTimestamp("2026-07-14 16:05:00").toISOString(),
    "2026-07-14T16:05:00.000Z",
  );
  assert.equal(
    normalizeUtcTimestamp("2026-07-14 16:05:00"),
    "2026-07-14T16:05:00.000Z",
  );
  assert.equal(
    normalizeShanghaiTimestamp("2026-07-15 00:05:00"),
    "2026-07-14T16:05:00.000Z",
  );
  assert.equal(
    formatLocalTime(new Date("2026-07-14T16:05:00.000Z")),
    "2026-07-15 00:05:00",
  );
});
