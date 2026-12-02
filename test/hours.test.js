import { test } from "node:test";
import assert from "node:assert/strict";
import { localClock, openings } from "../src/hours.js";

test("an opening until 24:00 and one from 00:00 the next day are one overnight opening", () => {
  assert.deepEqual(openings([{ day: "sat", open: "00:00", close: "06:00" }, { day: "fri", open: "20:00", close: "24:00" }]).map(({ parts: _parts, ...o }) => o), [
    { day: "fri", open: "20:00", close: "06:00", close_day: "sat" },
  ]);
  assert.deepEqual(openings([{ day: "mon", open: "00:00", close: "07:00" }, { day: "sun", open: "21:00", close: "24:00" }, { day: "mon", open: "09:00", close: "12:00" }]).map(({ parts: _parts, ...o }) => o), [
    { day: "mon", open: "09:00", close: "12:00" },
    { day: "sun", open: "21:00", close: "07:00", close_day: "mon" },
  ], "Sunday night runs into Monday morning, and is listed under Sunday");
});

test("openings that only touch midnight on one side, or fill a whole day, stay as published", () => {
  const strip = (/** @type {import("../src/schema.js").Hours[]} */ hours) => openings(hours).map(({ parts: _parts, ...o }) => o);
  assert.deepEqual(strip([{ day: "fri", open: "18:00", close: "24:00" }]), [{ day: "fri", open: "18:00", close: "24:00" }]);
  assert.deepEqual(strip([{ day: "sat", open: "00:00", close: "06:00" }]), [{ day: "sat", open: "00:00", close: "06:00" }], "no Friday opening runs into it");
  assert.deepEqual(strip([{ day: "fri", open: "20:00", close: "24:00" }, { day: "sat", open: "00:00", close: "24:00" }, { day: "sun", open: "00:00", close: "06:00" }]), [
    { day: "fri", open: "20:00", close: "24:00" },
    { day: "sat", open: "00:00", close: "24:00" },
    { day: "sun", open: "00:00", close: "06:00" },
  ], "a whole day between them is not folded into a night");
  assert.deepEqual(strip([{ day: "fri", open: "20:00", close: "24:00" }, { day: "sun", open: "00:00", close: "06:00" }]), [
    { day: "fri", open: "20:00", close: "24:00" },
    { day: "sun", open: "00:00", close: "06:00" },
  ], "only the next day continues a night");
});

test("localClock gives the day and minutes on the clock in a time zone, on both clock-change nights", () => {
  assert.deepEqual(localClock(new Date("2026-12-05T10:00:00Z"), "America/Los_Angeles"), { day: "sat", minutes: 120 });
  assert.deepEqual(localClock(new Date("2026-11-01T08:30:00Z"), "America/Los_Angeles"), { day: "sun", minutes: 90 }, "the first 01:30, daylight time");
  assert.deepEqual(localClock(new Date("2026-11-01T09:30:00Z"), "America/Los_Angeles"), { day: "sun", minutes: 90 }, "the second 01:30, after the clocks go back");
  assert.deepEqual(localClock(new Date("2026-11-01T10:30:00Z"), "America/Los_Angeles"), { day: "sun", minutes: 150 });
  assert.deepEqual(localClock(new Date("2026-03-08T10:30:00Z"), "America/Los_Angeles"), { day: "sun", minutes: 210 }, "03:30, after 02:00 was skipped");
  assert.deepEqual(localClock(new Date("2026-12-06T05:00:00Z"), "America/New_York"), { day: "sun", minutes: 0 }, "midnight is 00:00, not 24:00");
});
