// services.json, version 1: what one organization publishes about its services.
// validateFacts checks a parsed document and lists every problem with its path, so the kit
// can show each one next to its field and the hub can skip a site it cannot trust.

import { CATEGORIES, COSTS, DAYS, LANGUAGES, isKey } from "./vocab.js";

/**
 * @typedef {{ day: string, open: string, close: string }} Hours
 * @typedef {{
 *   id: string, name: string, category: string, description: string, hours: Hours[],
 *   languages: string[], id_required: boolean, cost: string, eligibility: string, notes: string
 * }} Service
 * @typedef {{ id: string, name: string, address: string, phone: string, website: string, sample: boolean }} Org
 * @typedef {{ version: 1, org: Org, updated: string, timezone: string, services: Service[] }} Facts
 * @typedef {{ path: string, message: string }} Problem
 */

export const LIMITS = Object.freeze({
  idLength: 48,
  nameLength: 80,
  addressLength: 160,
  phoneLength: 40,
  urlLength: 300,
  descriptionLength: 400,
  noteLength: 300,
  services: 20,
  hoursPerService: 21,
});

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
// A closing time may also be 24:00, the end of the day, for an opening that runs until midnight.
const CLOSE = /^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// C0 and C1 controls other than tab and newline, every bidirectional control (including U+061C),
// zero-width and other default-ignorable characters, line and paragraph separators, the soft hyphen,
// characters that render as blank (Hangul fillers, the blank braille cell), the Unicode tag block and
// the supplementary variation selectors and the interlinear annotation marks, which a renderer may use to hide the annotation: all can hide text from a reader but not from a model.
// The variation selectors U+FE00 to U+FE0F stay allowed, because emoji use them.
// Each code point is matched on its own, which is the intent, so the misleading-class rule does not apply.
// eslint-disable-next-line no-control-regex, no-misleading-character-class
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\ufffb]|[\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/u;

// Persian writes many words with a zero-width non-joiner inside them, and Indic scripts use the joiner
// after a virama, so one of the two between letters (or a letter's mark) and a letter is part of the word.
// Anywhere else, or two in a row, they are hidden characters like the rest.
const JOINER_IN_WORD = /(?<=[\p{L}\p{M}])[\u200c\u200d](?=\p{L})/gu;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Check a parsed services.json document.
 * @param {unknown} doc
 * @returns {{ ok: true, facts: Facts, problems: [] } | { ok: false, problems: Problem[] }}
 */
export function validateFacts(doc) {
  /** @type {Problem[]} */
  const problems = [];
  const fail = (/** @type {string} */ path, /** @type {string} */ message) => problems.push({ path, message });

  /**
   * @param {Record<string, unknown>} obj
   * @param {string} path
   * @param {string[]} allowed
   */
  const onlyKeys = (obj, path, allowed) => {
    for (const key of Object.keys(obj)) if (!allowed.includes(key)) fail(`${path}.${key}`, "is not a known field.");
  };

  /**
   * @param {unknown} value
   * @param {string} path
   * @param {{ max: number, required?: boolean, singleLine?: boolean }} rule
   */
  const text = (value, path, { max, required = true, singleLine = true }) => {
    if (typeof value !== "string") return fail(path, "must be text.");
    if (value !== value.trim()) return fail(path, "must not start or end with spaces.");
    if (required && value === "") return fail(path, "is required.");
    if ([...value].length > max) return fail(path, `must be at most ${max} characters.`);
    if (HIDDEN.test(value.replace(JOINER_IN_WORD, ""))) return fail(path, "contains hidden or control characters.");
    if (singleLine && /[\n\t]/.test(value)) return fail(path, "must be one line.");
    // Organization text is published inside the agent network's instructions, where the runtime
    // substitutes {names} and the upstream network builder rejects <placeholders> and TODO markers.
    if (/[{}<>]/.test(value)) return fail(path, "must not contain { } < or >.");
    if (/\bTODO\b/.test(value)) fail(path, "must not contain the word TODO.");
  };

  /**
   * @param {unknown} value
   * @param {string} path
   */
  const id = (value, path) => {
    if (typeof value !== "string" || !ID.test(value) || value.length > LIMITS.idLength) {
      fail(path, `must be lowercase letters and digits joined by single hyphens, at most ${LIMITS.idLength} characters.`);
    }
  };

  if (!isObject(doc)) return { ok: false, problems: [{ path: "$", message: "must be a JSON object." }] };
  onlyKeys(doc, "$", ["version", "org", "updated", "timezone", "services"]);
  if (doc.version !== 1) fail("$.version", "must be 1.");

  const org = doc.org;
  if (!isObject(org)) fail("$.org", "must be an object.");
  else {
    onlyKeys(org, "$.org", ["id", "name", "address", "phone", "website", "sample"]);
    id(org.id, "$.org.id");
    text(org.name, "$.org.name", { max: LIMITS.nameLength });
    text(org.address, "$.org.address", { max: LIMITS.addressLength });
    text(org.phone, "$.org.phone", { max: LIMITS.phoneLength, required: false });
    if (typeof org.phone === "string" && org.phone !== "" && !/^[0-9+()./ -]+$/.test(org.phone)) fail("$.org.phone", "may hold only digits, spaces and + ( ) . / -.");
    text(org.website, "$.org.website", { max: LIMITS.urlLength, required: false });
    if (typeof org.website === "string" && org.website !== "" && !isWebUrl(org.website)) fail("$.org.website", "must be an http or https address.");
    if (typeof org.sample !== "boolean") fail("$.org.sample", "must be true or false.");
  }

  if (typeof doc.updated !== "string" || !isDate(doc.updated)) fail("$.updated", "must be a date written YYYY-MM-DD.");
  if (typeof doc.timezone !== "string" || !isTimeZone(doc.timezone)) fail("$.timezone", "must be an IANA time zone such as America/Los_Angeles.");

  const services = doc.services;
  if (!Array.isArray(services) || services.length === 0) fail("$.services", "must list at least one service.");
  else if (services.length > LIMITS.services) fail("$.services", `may list at most ${LIMITS.services} services.`);
  else {
    const seen = new Set();
    services.forEach((service, i) => {
      const p = `$.services[${i}]`;
      if (!isObject(service)) return fail(p, "must be an object.");
      onlyKeys(service, p, ["id", "name", "category", "description", "hours", "languages", "id_required", "cost", "eligibility", "notes"]);
      id(service.id, `${p}.id`);
      if (seen.has(service.id)) fail(`${p}.id`, "is used by another service.");
      seen.add(service.id);
      text(service.name, `${p}.name`, { max: LIMITS.nameLength });
      if (!isKey(CATEGORIES, service.category)) fail(`${p}.category`, `must be one of ${Object.keys(CATEGORIES).join(", ")}.`);
      text(service.description, `${p}.description`, { max: LIMITS.descriptionLength, required: false, singleLine: false });
      text(service.eligibility, `${p}.eligibility`, { max: LIMITS.noteLength, required: false, singleLine: false });
      text(service.notes, `${p}.notes`, { max: LIMITS.noteLength, required: false, singleLine: false });
      if (typeof service.id_required !== "boolean") fail(`${p}.id_required`, "must be true or false.");
      if (!isKey(COSTS, service.cost)) fail(`${p}.cost`, `must be one of ${Object.keys(COSTS).join(", ")}.`);
      checkLanguages(service.languages, `${p}.languages`, fail);
      checkHours(service.hours, `${p}.hours`, fail);
    });
  }

  if (problems.length) return { ok: false, problems };
  return { ok: true, facts: /** @type {Facts} */ (/** @type {unknown} */ (doc)), problems: [] };
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {(path: string, message: string) => void} fail
 */
function checkLanguages(value, path, fail) {
  if (!Array.isArray(value) || value.length === 0) return fail(path, "must list at least one language.");
  const seen = new Set();
  value.forEach((code, i) => {
    if (!isKey(LANGUAGES, code)) fail(`${path}[${i}]`, `must be one of ${Object.keys(LANGUAGES).join(", ")}.`);
    else if (seen.has(code)) fail(`${path}[${i}]`, "is listed twice.");
    seen.add(code);
  });
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {(path: string, message: string) => void} fail
 */
function checkHours(value, path, fail) {
  if (!Array.isArray(value) || value.length === 0) return fail(path, "must list at least one opening.");
  if (value.length > LIMITS.hoursPerService) return fail(path, `may list at most ${LIMITS.hoursPerService} openings.`);
  /** @type {Map<string, Array<[number, number]>>} */
  const byDay = new Map();
  value.forEach((slot, i) => {
    const p = `${path}[${i}]`;
    if (!isObject(slot)) return fail(p, "must be an object.");
    for (const key of Object.keys(slot)) if (!["day", "open", "close"].includes(key)) fail(`${p}.${key}`, "is not a known field.");
    if (typeof slot.day !== "string" || !DAYS.includes(slot.day)) fail(`${p}.day`, `must be one of ${DAYS.join(", ")}.`);
    const open = typeof slot.open === "string" && TIME.test(slot.open) ? minutes(slot.open) : null;
    const close = typeof slot.close === "string" && CLOSE.test(slot.close) ? minutes(slot.close) : null;
    if (open === null) fail(`${p}.open`, "must be a 24-hour time written HH:MM.");
    if (close === null) fail(`${p}.close`, "must be a 24-hour time written HH:MM, or 24:00 for midnight.");
    if (open === null || close === null || typeof slot.day !== "string") return;
    if (close <= open) return fail(p, "must close after it opens on the same day.");
    const ranges = byDay.get(slot.day) ?? [];
    if (ranges.some(([a, b]) => open < b && a < close)) fail(p, "overlaps another opening on the same day.");
    ranges.push([open, close]);
    byDay.set(slot.day, ranges);
  });
}

/**
 * Minutes since midnight for an HH:MM time.
 * @param {string} hhmm
 */
export function minutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** @param {string} value */
function isDate(value) {
  const match = DATE.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** @param {string} value */
export function isTimeZone(value) {
  if (!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/.test(value) && value !== "UTC") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** @param {string} value */
export function isWebUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}
