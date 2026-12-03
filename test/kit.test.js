import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { downloadEntries, factsFromForm, formHours, kitFiles, slugify } from "../src/kit.js";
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

test("a closing time earlier than the opening time is the next morning, published as two openings either side of midnight", () => {
  const f = form();
  f.services[0].days = { fri: { open: "20:00", close: "06:00" }, sun: { open: "21:30", close: "07:00" } };
  const doc = factsFromForm(f);
  assert.deepEqual(doc.services[0].hours, [
    { day: "mon", open: "00:00", close: "07:00" },
    { day: "fri", open: "20:00", close: "24:00" },
    { day: "sat", open: "00:00", close: "06:00" },
    { day: "sun", open: "21:30", close: "24:00" },
  ], "Sunday night ends on Monday morning");
  assert.deepEqual(validateFacts(doc).problems, []);
  f.services[0].days = { tue: { open: "09:00", close: "09:00" } };
  assert.deepEqual(validateFacts(factsFromForm(f)).problems.map((p) => p.path), ["$.services[0].hours[0]"], "the same time twice is a mistake, not a whole day and night");
});

test("each published opening is traced back to the form field it came from, so a problem points at the right box", () => {
  const traced = formHours({ fri: { open: "20:00", close: "06:00" }, sat: { open: "05:00", close: "12:00" } });
  assert.deepEqual(traced.map((h) => [h.day, h.open, h.close, h.field.day, h.field.end]), [
    ["fri", "20:00", "24:00", "fri", "open"],
    ["sat", "00:00", "06:00", "fri", "close"],
    ["sat", "05:00", "12:00", "sat", "open"],
  ]);
  const f = form();
  f.services[0].days = { fri: { open: "20:00", close: "06:00" }, sat: { open: "05:00", close: "12:00" } };
  assert.deepEqual(validateFacts(factsFromForm(f)).problems.map((p) => `${p.path} ${p.message}`), ["$.services[0].hours[2] overlaps another opening on the same day."],
    "Saturday's opening overlaps the end of Friday night");
});

test("a day can hold two openings, such as 9 to 12 and 4 to 7, and the second can run overnight", () => {
  const f = form();
  f.services[0].days = {
    sat: [{ open: "09:00", close: "12:00" }, { open: "16:00", close: "19:00" }],
    mon: [{ open: "09:00", close: "12:00" }, { open: "20:00", close: "06:00" }],
    wed: [{ open: "10:00", close: "11:00" }, { open: "", close: "" }],
  };
  const doc = factsFromForm(f);
  assert.deepEqual(doc.services[0].hours, [
    { day: "mon", open: "09:00", close: "12:00" },
    { day: "mon", open: "20:00", close: "24:00" },
    { day: "tue", open: "00:00", close: "06:00" },
    { day: "wed", open: "10:00", close: "11:00" },
    { day: "sat", open: "09:00", close: "12:00" },
    { day: "sat", open: "16:00", close: "19:00" },
  ], "an empty second opening is left out");
  assert.deepEqual(validateFacts(doc).problems, []);
  const overlapping = formHours({ thu: [{ open: "09:00", close: "13:00" }, { open: "12:00", close: "15:00" }] });
  assert.deepEqual(overlapping.map((h) => h.field), [{ day: "thu", slot: 0, end: "open" }, { day: "thu", slot: 1, end: "open" }]);
  f.services[0].days = { thu: [{ open: "09:00", close: "13:00" }, { open: "12:00", close: "15:00" }] };
  assert.deepEqual(validateFacts(factsFromForm(f)).problems.map((p) => p.path), ["$.services[0].hours[1]"], "the second opening is the one reported");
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

test("services with the same long name get unique ids that all fit the id limit, and a name that fits keeps its id", () => {
  const long = "Groceries and fresh produce for nearby families"; // its id is 47 characters
  const word = "a".repeat(48);
  const base = form();
  const service = base.services[1];
  const f = { ...base, services: [...Array(10)].map(() => ({ ...service, name: long })).concat([{ ...service, name: word }, { ...service, name: word }]) };
  const doc = factsFromForm(f);
  const ids = doc.services.map((s) => s.id);
  assert.equal(ids[0], slugify(long), "the first keeps the id its name gives");
  assert.equal(ids[10], word);
  assert.equal(new Set(ids).size, ids.length, "every id is unique");
  for (const id of ids) assert.ok(id.length <= 48, `${id} is ${id.length} characters`);
  assert.match(ids[9], /-10$/);
  const result = validateFacts(doc);
  assert.ok(result.ok, JSON.stringify(result.ok ? [] : result.problems));
});

test("the download's entries put every file and the runtime under one organization folder, and a failed runtime transfer is reported, not thrown", async () => {
  const files = { "index.html": "<p>hi</p>", "services.json": "{}" };
  /** @param {string} file */
  const ok = async (file) => new Response(`runtime ${file}`);
  const out = await downloadEntries("pantry", files, ["a.js", "b/c.js"], ok);
  assert.ok(out.ok);
  assert.deepEqual(out.entries.map((e) => e.name), ["pantry/index.html", "pantry/services.json", "pantry/runtime/a.js", "pantry/runtime/b/c.js"]);
  assert.equal(new TextDecoder().decode(/** @type {Uint8Array} */ (out.entries[3].data)), "runtime b/c.js");
  assert.deepEqual(await downloadEntries("pantry", files, ["a.js", "b.js"], async (file) => new Response("", { status: file === "b.js" ? 404 : 200 })), { ok: false, file: "b.js", status: 404 });
  assert.deepEqual(await downloadEntries("pantry", files, ["a.js"], async () => { throw new TypeError("Failed to fetch"); }), { ok: false, file: "a.js", status: null });
  const broken = new Response(new ReadableStream({ pull: (controller) => controller.error(new Error("connection reset")) }));
  assert.deepEqual(await downloadEntries("pantry", files, ["a.js"], async () => broken), { ok: false, file: "a.js", status: null });
});
