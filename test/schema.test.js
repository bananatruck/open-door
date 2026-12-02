import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { validateFacts } from "../src/schema.js";
import { ROOT } from "../scripts/runtime-files.mjs";

/** @returns {any} */
function valid() {
  return {
    version: 1,
    org: { id: "test-pantry", name: "Test Pantry", address: "1 Main Street", phone: "555-0100", website: "", sample: true },
    updated: "2026-12-01",
    timezone: "America/Los_Angeles",
    services: [
      {
        id: "groceries", name: "Groceries", category: "food", description: "", eligibility: "", notes: "",
        hours: [{ day: "sat", open: "09:00", close: "12:00" }], languages: ["en"], id_required: false, cost: "free",
      },
    ],
  };
}

/**
 * @param {(doc: any) => void} change
 * @returns {string[]}
 */
function problemsAfter(change) {
  const doc = valid();
  change(doc);
  const result = validateFacts(doc);
  assert.equal(result.ok, false, "expected the change to be rejected");
  return result.problems.map((p) => `${p.path} ${p.message}`);
}

test("accepts a minimal valid document", () => {
  assert.equal(validateFacts(valid()).ok, true);
});

test("every sample organization in orgs/ is valid", async () => {
  for (const file of await readdir(join(ROOT, "orgs"))) {
    const result = validateFacts(JSON.parse(await readFile(join(ROOT, "orgs", file), "utf8")));
    assert.deepEqual(result.problems, [], file);
  }
});

test("rejects a document that is not an object", () => {
  for (const doc of [null, [], "x", 1]) assert.equal(validateFacts(doc).ok, false);
});

test("rejects unknown fields at every level", () => {
  assert.ok(problemsAfter((d) => (d.extra = 1)).includes("$.extra is not a known field."));
  assert.ok(problemsAfter((d) => (d.org.extra = 1)).includes("$.org.extra is not a known field."));
  assert.ok(problemsAfter((d) => (d.services[0].extra = 1)).includes("$.services[0].extra is not a known field."));
  assert.ok(problemsAfter((d) => (d.services[0].hours[0].extra = 1)).includes("$.services[0].hours[0].extra is not a known field."));
});

test("rejects a wrong version", () => {
  assert.ok(problemsAfter((d) => (d.version = 2)).includes("$.version must be 1."));
});

test("rejects bad ids and duplicate service ids", () => {
  for (const id of ["Test", "a--b", "-a", "a_b", "", "a".repeat(49)]) {
    assert.match(problemsAfter((d) => (d.org.id = id)).join("\n"), /\$\.org\.id must be lowercase/);
  }
  const dup = problemsAfter((d) => d.services.push({ ...d.services[0] }));
  assert.ok(dup.includes("$.services[1].id is used by another service."));
});

test("rejects missing, padded, overlong and multi-line text", () => {
  assert.ok(problemsAfter((d) => (d.org.name = "")).includes("$.org.name is required."));
  assert.ok(problemsAfter((d) => (d.org.name = " Pantry")).includes("$.org.name must not start or end with spaces."));
  assert.ok(problemsAfter((d) => (d.org.name = "x".repeat(81))).includes("$.org.name must be at most 80 characters."));
  assert.ok(problemsAfter((d) => (d.org.address = "a\nb")).includes("$.org.address must be one line."));
  assert.ok(problemsAfter((d) => (d.org.name = 5)).includes("$.org.name must be text."));
  assert.equal(validateFacts({ ...valid(), services: [{ ...valid().services[0], notes: "line one\nline two" }] }).ok, true);
});

test("rejects braces, angle brackets and TODO in any text, because the text reaches the agent's instructions", () => {
  for (const name of ["Pantry {site_name}", "<b>Pantry</b>"]) {
    assert.ok(problemsAfter((d) => (d.org.name = name)).includes("$.org.name must not contain { } < or >."));
  }
  assert.ok(problemsAfter((d) => (d.services[0].notes = "kids < 5")).includes("$.services[0].notes must not contain { } < or >."));
  assert.ok(problemsAfter((d) => (d.services[0].description = "TODO later")).includes("$.services[0].description must not contain the word TODO."));
});

test("rejects hidden characters: bidirectional controls, zero-width characters and Unicode tags", () => {
  for (const hidden of ["\u202e", "\u200b", "\u2066", "\u{e0041}", "\u0007"]) {
    assert.ok(problemsAfter((d) => (d.services[0].notes = `ok${hidden}ok`)).includes("$.services[0].notes contains hidden or control characters."));
  }
});

test("rejects the other invisible characters too: interlinear annotation marks, the Arabic letter mark, line separators, the soft hyphen, blank fillers and supplementary variation selectors", () => {
  const invisible = ["\ufff9", "\ufffa", "\ufffb", "\u061c", "\u2028", "\u2029", "\u00ad", "\u034f", "\u115f", "\u1160", "\u17b4", "\u180e", "\u2065", "\u2800", "\u3164", "\uffa0", "\u{e0100}", "\u{1bca0}"];
  for (const hidden of invisible) {
    assert.ok(problemsAfter((d) => (d.services[0].notes = `Bring a bag${hidden}today`)).includes("$.services[0].notes contains hidden or control characters."), `U+${hidden.codePointAt(0)?.toString(16)}`);
  }
  const ok = valid();
  ok.services[0].notes = "Café, 食物, ❤️ and a non-breaking\u00a0space are fine.";
  assert.equal(validateFacts(ok).ok, true, "accents, other scripts, emoji with their variation selector and visible spaces pass");
});

test("a zero-width non-joiner or joiner between two letters, which Persian and Indic scripts need, passes; anywhere else it is rejected", () => {
  const persian = valid();
  persian.services[0].notes = "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 \u0646\u0627\u0646";
  assert.equal(validateFacts(persian).ok, true, "Persian with a non-joiner inside a word");
  const hindi = valid();
  hindi.services[0].notes = "\u0915\u094d\u200d\u0937";
  assert.equal(validateFacts(hindi).ok, true, "Devanagari with a joiner after a virama");
  for (const notes of ["a\u200c\u200cb", "\u200cab", "ab\u200c", "a \u200c b", "a\u200d\u200bb"]) {
    assert.ok(problemsAfter((d) => (d.services[0].notes = notes)).includes("$.services[0].notes contains hidden or control characters."), JSON.stringify(notes));
  }
});

test("checks phone and website formats", () => {
  assert.ok(problemsAfter((d) => (d.org.phone = "call us")).includes("$.org.phone may hold only digits, spaces and + ( ) . / -."));
  for (const website of ["javascript:alert(1)", "ftp://x.example", "https://user:pw@x.example", "not a url"]) {
    assert.ok(problemsAfter((d) => (d.org.website = website)).includes("$.org.website must be an http or https address."), website);
  }
  const ok = valid();
  ok.org.website = "https://pantry.example/";
  assert.equal(validateFacts(ok).ok, true);
});

test("checks the updated date and the time zone", () => {
  for (const updated of ["2026-02-30", "2026-13-01", "01/12/2026", ""]) {
    assert.ok(problemsAfter((d) => (d.updated = updated)).includes("$.updated must be a date written YYYY-MM-DD."), updated);
  }
  for (const timezone of ["Mars/Base", "PST", "", "../etc"]) {
    assert.ok(problemsAfter((d) => (d.timezone = timezone)).some((p) => p.startsWith("$.timezone")), timezone);
  }
});

test("checks the vocabularies: category, cost and languages", () => {
  assert.ok(problemsAfter((d) => (d.services[0].category = "pizza"))[0].startsWith("$.services[0].category must be one of food"));
  assert.ok(problemsAfter((d) => (d.services[0].cost = "cheap"))[0].startsWith("$.services[0].cost must be one of free"));
  assert.ok(problemsAfter((d) => (d.services[0].languages = []))[0] === "$.services[0].languages must list at least one language.");
  assert.ok(problemsAfter((d) => (d.services[0].languages = ["en", "xx"]))[0].startsWith("$.services[0].languages[1] must be one of"));
  assert.ok(problemsAfter((d) => (d.services[0].languages = ["en", "en"])).includes("$.services[0].languages[1] is listed twice."));
  assert.ok(problemsAfter((d) => (d.services[0].languages = ["__proto__"]))[0].startsWith("$.services[0].languages[0] must be one of"));
});

test("checks opening hours: day, format, order and overlaps", () => {
  const hours = (/** @type {any[]} */ h) => problemsAfter((d) => (d.services[0].hours = h));
  assert.ok(hours([]).includes("$.services[0].hours must list at least one opening."));
  assert.ok(hours([{ day: "saturday", open: "09:00", close: "10:00" }])[0].startsWith("$.services[0].hours[0].day must be one of"));
  assert.ok(hours([{ day: "sat", open: "9:00", close: "10:00" }]).includes("$.services[0].hours[0].open must be a 24-hour time written HH:MM."));
  assert.ok(hours([{ day: "sat", open: "09:00", close: "24:30" }]).includes("$.services[0].hours[0].close must be a 24-hour time written HH:MM, or 24:00 for midnight."));
  assert.ok(hours([{ day: "sat", open: "24:00", close: "24:00" }]).includes("$.services[0].hours[0].open must be a 24-hour time written HH:MM."), "24:00 only ends a day");
  const midnight = valid();
  midnight.services[0].hours = [{ day: "sat", open: "18:00", close: "24:00" }, { day: "sat", open: "09:00", close: "12:00" }];
  assert.equal(validateFacts(midnight).ok, true, "an opening may run until midnight, written 24:00");
  assert.ok(hours([{ day: "sat", open: "10:00", close: "10:00" }]).includes("$.services[0].hours[0] must close after it opens on the same day."));
  assert.ok(hours([{ day: "sat", open: "09:00", close: "11:00" }, { day: "sat", open: "10:30", close: "12:00" }]).includes("$.services[0].hours[1] overlaps another opening on the same day."));
  const ok = valid();
  ok.services[0].hours = [{ day: "sat", open: "09:00", close: "11:00" }, { day: "sat", open: "11:00", close: "12:00" }];
  assert.equal(validateFacts(ok).ok, true, "back-to-back openings do not overlap");
});

test("lists every problem, not only the first", () => {
  const doc = valid();
  doc.org.name = "";
  doc.services[0].cost = "x";
  doc.updated = "x";
  const result = validateFacts(doc);
  assert.equal(result.ok, false);
  assert.equal(result.problems.length, 3);
});
