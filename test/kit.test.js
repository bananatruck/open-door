import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { factsFromForm, kitFiles, slugify } from "../src/kit.js";
import { validateFacts } from "../src/schema.js";
import { ROOT } from "../scripts/runtime-files.mjs";

/** @returns {import("../src/kit.js").KitForm} */
function form() {
  return {
    name: "Saint Agnès Food Shelf", id: "", address: "12 Elm Street", phone: "555-0100", website: "", sample: false,
    updated: "2026-12-01", timezone: "America/Chicago",
    services: [
      {
        name: "Groceries", category: "food", description: "Bags of food.",
        days: { mon: { open: "", close: "" }, sat: { open: "09:00", close: "11:00" }, tue: { open: "10:00", close: "12:00" } },
        languages: ["en", "es"], id_required: "no", cost: "free", eligibility: " Anyone. ", notes: "",
      },
      {
        name: "Groceries", category: "food", description: "", days: { wed: { open: "15:00", close: "17:00" } },
        languages: ["en"], id_required: "yes", cost: "free", eligibility: "", notes: "",
      },
    ],
  };
}

test("slugify removes accents and joins words with single hyphens, cutting at a word", () => {
  assert.equal(slugify("Saint Agnès Food Shelf!"), "saint-agnes-food-shelf");
  assert.equal(slugify("  --  "), "");
  assert.equal(slugify("alpha beta gamma", 12), "alpha-beta");
});

test("slugify spells out letters that have no accent to strip, and keeps a last word that fits exactly", () => {
  assert.equal(slugify("Æther Œuvre Straße Øster Łódź"), "aether-oeuvre-strasse-oster-lodz");
  assert.equal(slugify(`${"a".repeat(40)} bbbbbbb cc`), `${"a".repeat(40)}-bbbbbbb`, "48 characters hold the second word");
});

test("a filled form becomes a valid services.json with ids, week-ordered hours and trimmed text", () => {
  const doc = factsFromForm(form());
  const result = validateFacts(doc);
  assert.deepEqual(result.problems, []);
  assert.equal(doc.org.id, "saint-agnes-food-shelf");
  assert.deepEqual(doc.services.map((s) => s.id), ["groceries", "groceries-2"], "repeated names get distinct ids");
  assert.deepEqual(doc.services[0].hours, [{ day: "tue", open: "10:00", close: "12:00" }, { day: "sat", open: "09:00", close: "11:00" }]);
  assert.equal(doc.services[0].eligibility, "Anyone.");
  assert.equal(doc.services[1].id_required, true);
});

test("an explicit id wins over the name", () => {
  assert.equal(factsFromForm({ ...form(), id: "my-shelf" }).org.id, "my-shelf");
});

test("half-filled hours and an unanswered ID question reach the validator as problems, never as guesses", () => {
  const f = form();
  f.services[0].days.sun = { open: "10:00", close: "" };
  f.services[0].id_required = "";
  const result = validateFacts(factsFromForm(f));
  assert.equal(result.ok, false);
  const paths = result.problems.map((p) => p.path);
  assert.ok(paths.includes("$.services[0].hours[2].close"));
  assert.ok(paths.includes("$.services[0].id_required"));
});

test("a closing time of midnight, which a time field gives as 00:00, is published as 24:00", () => {
  const f = form();
  f.services[0].days.fri = { open: "18:00", close: "00:00" };
  const doc = factsFromForm(f);
  assert.deepEqual(doc.services[0].hours.find((h) => h.day === "fri"), { day: "fri", open: "18:00", close: "24:00" });
  assert.deepEqual(validateFacts(doc).problems, []);
});

test("a day entered as 00:00 to 00:00 is published as open all day, 00:00 to 24:00", () => {
  const f = form();
  f.services[0].days.sun = { open: "00:00", close: "00:00" };
  const doc = factsFromForm(f);
  assert.deepEqual(doc.services[0].hours.find((h) => h.day === "sun"), { day: "sun", open: "00:00", close: "24:00" });
  assert.deepEqual(validateFacts(doc).problems, []);
});

test("the download has the site's files and a README that names the network file", async () => {
  const doc = factsFromForm(form());
  const result = validateFacts(doc);
  assert.ok(result.ok);
  const { parseHocon } = await import(join(ROOT, "site/runtime/hocon.js"));
  const rules = parseHocon(await readFile(join(ROOT, "upstream/agentify-website/templates/network.hocon"), "utf8")).commondefs.replacement_strings;
  const files = kitFiles(result.facts, { rules, bridgePage: "<html></html>" });
  assert.ok(files["README.txt"].includes("saint_agnes_food_shelf.network.json"));
  assert.ok(files["index.html"].includes("<h1>Saint Agnès Food Shelf</h1>"));
  assert.equal(JSON.parse(files["services.json"]).org.id, "saint-agnes-food-shelf");
});
