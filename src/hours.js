// Openings as people read them. services.json publishes each opening within one day, so a shelter open
// from 20:00 on Friday to 06:00 on Saturday is published as Friday 20:00-24:00 and Saturday 00:00-06:00.
// openings() joins such a pair back into one overnight opening for the page, the cards and the agents,
// and localClock() gives the time on an organization's own clock for "open now".

import { DAYS } from "./vocab.js";
import { minutes } from "./schema.js";

/**
 * @typedef {import("./schema.js").Hours} Hours
 * @typedef {{ day: string, open: string, close: string, close_day?: string, parts: Hours[] }} Opening
 */

/**
 * The day after a day of the week.
 * @param {string} day
 */
export function nextDay(day) {
  return DAYS[(DAYS.indexOf(day) + 1) % DAYS.length];
}

/**
 * The published openings in week order, with each night joined: an opening that starts after 00:00 and
 * runs until 24:00, followed by one on the next day that starts at 00:00 and ends before 24:00, is one
 * opening from the first day's open to the next day's close. A whole day (00:00 to 24:00) is never part
 * of a night, so a run of whole days stays as published. parts holds the published openings it is made of.
 * @param {Hours[]} hours
 * @returns {Opening[]}
 */
export function openings(hours) {
  const sorted = [...hours].sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || a.open.localeCompare(b.open));
  /** @type {Map<Hours, Hours>} */
  const nights = new Map();
  const mornings = new Set();
  for (const h of sorted) {
    if (h.close !== "24:00" || h.open === "00:00") continue;
    const morning = sorted.find((m) => m.day === nextDay(h.day) && m.open === "00:00" && m.close !== "24:00");
    if (morning && !mornings.has(morning)) {
      nights.set(h, morning);
      mornings.add(morning);
    }
  }
  /** @type {Opening[]} */
  const out = [];
  for (const h of sorted) {
    if (mornings.has(h)) continue;
    const morning = nights.get(h);
    out.push(morning
      ? { day: h.day, open: h.open, close: morning.close, close_day: morning.day, parts: [h, morning] }
      : { day: h.day, open: h.open, close: h.close, parts: [h] });
  }
  return out;
}

/**
 * The day of the week and the minutes since midnight on the clock in a time zone at a moment.
 * @param {Date} now
 * @param {string} timeZone
 */
export function localClock(now, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).formatToParts(now);
  const get = (/** @type {string} */ type) => parts.find((p) => p.type === type)?.value ?? "";
  const day = get("weekday").toLowerCase().slice(0, 3);
  if (!DAYS.includes(day)) throw new Error(`Unexpected weekday ${get("weekday")}`);
  return { day, minutes: minutes(`${get("hour")}:${get("minute")}`) };
}

/**
 * Whether a published opening is open at a time on the organization's clock. It closes at its closing minute.
 * @param {Hours} part
 * @param {{ day: string, minutes: number }} clock
 */
export function isOpenAt(part, clock) {
  return part.day === clock.day && minutes(part.open) <= clock.minutes && clock.minutes < minutes(part.close);
}
