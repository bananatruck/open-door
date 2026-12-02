import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { LANGS, STRINGS, translate } from "../site/i18n.js";
import { REASONS } from "../src/search.js";
import { CATEGORIES, COSTS, DAYS, LANGUAGES } from "../src/vocab.js";
import { ROOT } from "../scripts/runtime-files.mjs";

/** Keys that are empty on purpose in a language: the note that the chat is in English is not needed in English. */
/** @type {Record<string, string[]>} */
const EMPTY = { en: ["assistant_english"], es: [] };

test("every key of the page's text exists in every language, with the same {slots}, and none is empty by accident", () => {
  const slots = (/** @type {string} */ text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const lang of LANGS) {
    for (const other of LANGS) {
      const missing = Object.keys(STRINGS[other]).filter((key) => !(key in STRINGS[lang]));
      assert.deepEqual(missing, [], `keys in ${other} but not in ${lang}`);
    }
    for (const [key, text] of Object.entries(STRINGS[lang])) {
      assert.deepEqual(slots(text), slots(STRINGS.en[key]), `${lang}.${key} has the same slots as English`);
      if (!(EMPTY[lang] ?? []).includes(key)) assert.notEqual(text.trim(), "", `${lang}.${key} is empty`);
    }
  }
});

test("every key the page asks for exists: in the HTML, in app.js, and for each category, day, language, cost and reason", async () => {
  const html = await readFile(join(ROOT, "site", "index.html"), "utf8");
  const app = await readFile(join(ROOT, "site", "app.js"), "utf8");
  const used = [
    ...[...html.matchAll(/data-i18n(?:-label)?="([^"]+)"/g)].map((m) => m[1]),
    ...[...app.matchAll(/\bt\("([a-z_]+)"/g)].map((m) => m[1]),
    ...Object.keys(CATEGORIES).map((k) => `cat_${k}`),
    ...DAYS.map((d) => `day_${d}`),
    ...Object.keys(LANGUAGES).map((k) => `lang_${k}`),
    ...Object.keys(COSTS).map((k) => `cost_${k}`),
    ...Object.keys(REASONS).map((k) => `reason_${k}`),
    "today_lower", "tomorrow_lower", "today", "tomorrow",
  ];
  assert.ok(used.length > 100);
  for (const lang of LANGS) assert.deepEqual(used.filter((key) => !(key in STRINGS[lang])), [], `missing in ${lang}`);
  // Keys chosen at run time (t(cond ? "a" : "b"), a key kept in a variable) appear in app.js as quoted literals.
  const literals = [...app.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  const unused = Object.keys(STRINGS.en).filter((key) => !used.includes(key) && !literals.includes(key));
  assert.deepEqual(unused, [], "every key is used somewhere");
});

test("translate fills slots and falls back to English only for a language it does not have", () => {
  assert.equal(translate("es", "summary", { who: "Usted buscó", filters: "Comida", count: 2, total: 9 }), "Usted buscó: Comida. 2 de 9 servicios coinciden.");
  assert.equal(translate("fr", "search"), "Search");
  assert.throws(() => translate("en", "no_such_key"), /No text for no_such_key/);
});
