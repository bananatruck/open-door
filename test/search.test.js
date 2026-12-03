import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { REASONS, findServices, interpret, normalize, parseQuery, sampleScope, weekday } from "../src/search.js";
import { ROOT } from "../scripts/runtime-files.mjs";

/** @returns {Promise<import("../src/search.js").Site[]>} */
async function samples() {
  const sites = [];
  for (const file of (await readdir(join(ROOT, "orgs"))).sort()) {
    sites.push({ source: `https://example.test/orgs/${file}`, facts: JSON.parse(await readFile(join(ROOT, "orgs", file), "utf8")) });
  }
  return sites;
}

// Saturday 2026-12-05, 10:00 in Los Angeles.
const SATURDAY = { now: new Date("2026-12-05T18:00:00Z"), timeZone: "America/Los_Angeles" };

test("normalize lowercases, strips accents and apostrophes, and pads with spaces", () => {
  assert.equal(normalize("Sábado, ESPAÑOL! I don't"), " sabado espanol i dont ");
});

test("parseQuery reads category, day, language and no-ID from plain words", () => {
  const { filters, words } = parseQuery("Where can I get groceries on Saturday without ID? I speak Spanish.");
  assert.deepEqual(filters, { category: "food", day: "sat", language: "es", noId: true });
  assert.deepEqual(words, { category: "groceries", day: "saturday", language: "spanish", no_id: "without id" });
});

test("parseQuery reads Spanish words", () => {
  assert.deepEqual(parseQuery("Necesito comida el sábado, sin identificación, hablo español").filters, { category: "food", day: "sat", language: "es", noId: true });
});

test("parseQuery reads common Spanish words and plurals for each kind of help", () => {
  const cases = {
    "¿Dónde hay duchas mañana?": "hygiene",
    "alimentos para mi familia": "food",
    "necesito una vacuna": "health",
    "clínicas gratis": "health",
    "zapatos y abrigos": "clothing",
    "un refugio para esta noche": "shelter",
    "abogados gratis": "legal",
    "clases para niños": "learning",
    "ayuda con las tareas": "learning",
  };
  for (const [text, category] of Object.entries(cases)) assert.equal(parseQuery(text).filters.category, category, text);
});

test("parseQuery matches whole words only", () => {
  assert.deepEqual(parseQuery("I need a sandwich at the eatery").filters, {}, "'eat' inside 'eatery' is not a match");
  assert.deepEqual(parseQuery("Is there an ideal place?").filters, {}, "'id' inside 'ideal' is not a match");
});

test("parseQuery takes the earliest category word when several appear", () => {
  assert.equal(parseQuery("a shower and then lunch").filters.category, "hygiene");
});

test("parseQuery recognizes several ways to say no ID", () => {
  for (const text of ["I don't have ID", "no id required", "I lost my identification", "without any papers", "sin papeles"]) {
    assert.equal(parseQuery(text).filters.noId, true, text);
  }
  assert.equal(parseQuery("what ID do I need").filters.noId, undefined);
});

test("parseQuery reads the Spanish way to say I have no ID", () => {
  for (const text of ["Necesito comida el sábado, no tengo identificación", "no tengo ID", "No tengo papeles", "no tengo documentos"]) {
    assert.equal(parseQuery(text).filters.noId, true, text);
  }
  assert.equal(parseQuery("tengo identificación").filters.noId, undefined);
});

test("a negated word is never applied as its opposite, and is reported as not used", () => {
  const notSpanish = parseQuery("food, but not Spanish");
  assert.deepEqual(notSpanish.filters, { category: "food" });
  assert.deepEqual(notSpanish.unread, [{ kind: "language", word: "spanish", reason: "said with a negative, so it is not used as a filter" }]);
  assert.equal(parseQuery("I'm not without id").filters.noId, undefined);
  assert.equal(parseQuery("I don't speak English").filters.language, undefined);
  assert.equal(parseQuery("no hablo inglés").filters.language, undefined);
  assert.deepEqual(parseQuery("no ID, food on Saturday").filters, { category: "food", day: "sat", noId: true }, "a no-ID phrase does not negate the next word");
});

test("a second kind of help or day, and times the search cannot read, are reported instead of dropped silently", () => {
  const out = interpret({ query: "I need a shower and food on saturday or sunday morning" }, SATURDAY);
  assert.deepEqual(out.filters, { category: "hygiene", day: "sat" });
  assert.deepEqual(out.ignored, [
    { field: "query", value: "food", reason: "only one kind of help is searched at a time; search again for it" },
    { field: "query", value: "sunday", reason: "only one day is searched at a time; search again for it" },
    { field: "query", value: "morning", reason: "times of day are not searched; every opening that day is listed" },
  ]);
  assert.deepEqual(interpret({ query: "Is the clinic open this evening?" }, SATURDAY).ignored, [{ field: "query", value: "evening", reason: "times of day are not searched; every opening that day is listed" }]);
  assert.deepEqual(interpret({ query: "comida mañana" }, SATURDAY).ignored, [{ field: "query", value: "mañana", reason: "can mean tomorrow or morning, so no day was set from it" }]);
  assert.deepEqual(interpret({ query: "food or clothes", category: "clothing" }, SATURDAY).ignored, [], "a field the caller set replaces what the words said");
});

test("weekday uses the directory's time zone", () => {
  const instant = new Date("2026-12-06T05:30:00Z"); // Saturday 21:30 in Los Angeles, Sunday in UTC
  assert.equal(weekday(instant, "America/Los_Angeles"), "sat");
  assert.equal(weekday(instant, "UTC"), "sun");
});

test("interpret resolves today and tomorrow, and says so", () => {
  const today = interpret({ query: "food today" }, SATURDAY);
  assert.equal(today.filters.day, "sat");
  assert.equal(today.interpreted.find((a) => a.filter === "day")?.label, "Saturday (today, in America/Los_Angeles)");
  assert.equal(interpret({ query: "food tomorrow" }, SATURDAY).filters.day, "sun");
});

test("tomorrow is the next calendar day in the directory's time zone, even on the night clocks spring forward", () => {
  // Saturday 2026-03-07 at 23:30 in Los Angeles; the clocks jump from 02:00 to 03:00 on Sunday, so 24 hours later is Monday 00:30.
  const night = { now: new Date("2026-03-08T07:30:00Z"), timeZone: "America/Los_Angeles" };
  assert.equal(interpret({ query: "food tomorrow" }, night).filters.day, "sun");
  // Saturday 2026-10-31 at 23:30, the night before the clocks fall back.
  assert.equal(interpret({ day: "tomorrow" }, { now: new Date("2026-11-01T06:30:00Z"), timeZone: "America/Los_Angeles" }).filters.day, "sun");
});

test("structured fields win over the query, and unreadable fields are reported, not guessed", () => {
  const out = interpret({ query: "groceries on Saturday", day: "tuesday", category: "pizza", language: "es" }, SATURDAY);
  assert.equal(out.filters.day, "tue");
  assert.equal(out.filters.category, "food", "falls back to the query when the field cannot be read");
  assert.deepEqual(out.ignored, [{ field: "category", value: "pizza", reason: "not a known category" }]);
  assert.equal(out.interpreted.find((a) => a.filter === "day")?.from, "the day field");
  assert.equal(interpret({ no_id: "yes" }, SATURDAY).ignored[0].field, "no_id");
  assert.equal(interpret({ query: "no id", no_id: false }, SATURDAY).filters.noId, undefined, "an explicit false wins");
});

test("the demo question finds exactly the two Saturday food services that need no ID and serve Spanish, earliest first", async () => {
  const out = findServices(await samples(), { query: "Where can I get groceries on Saturday without ID? I speak Spanish." }, SATURDAY);
  assert.deepEqual(out.results.map((r) => `${r.org_id}/${r.service_id}`), ["linden-street-pantry/groceries", "riverside-commons/produce-table"]);
  assert.deepEqual(out.results[0].hours, [{ day: "sat", day_label: "Saturday", open: "09:00", close: "12:00" }]);
  assert.equal(out.results[0].source, "https://example.test/orgs/linden-street-pantry.json");
  assert.equal(out.results[0].updated, "2026-12-01");
  assert.deepEqual(out.results[0].languages, ["English", "Spanish"]);
  assert.equal(out.interpreted.length, 4);
  assert.match(out.note, /fictional samples/);
});

test("today means each organization's own today, in the time zone its hours are published in", () => {
  /** @param {string} id @param {string} timezone */
  const site = (id, timezone) => ({
    source: `https://${id}.example/services.json`,
    facts: /** @type {import("../src/schema.js").Facts} */ ({
      version: 1, updated: "2026-12-01", timezone,
      org: { id, name: id, address: "1 Main Street", phone: "", website: "", sample: true },
      services: [{
        id: "meals", name: "Meals", category: "food", description: "", eligibility: "", notes: "", languages: ["en"], id_required: false, cost: "free",
        hours: [{ day: "sat", open: "09:00", close: "10:00" }, { day: "sun", open: "09:00", close: "10:00" }],
      }],
    }),
  });
  // Saturday 20:30 in Los Angeles is already Sunday 00:30 in Puerto Rico, the second site's time zone.
  const now = new Date("2026-12-06T04:30:00Z");
  const out = findServices([site("west", "America/Los_Angeles"), site("east", "America/Puerto_Rico")], { query: "food today" }, { now, timeZone: "America/Los_Angeles" });
  assert.deepEqual(out.results.map((r) => [r.org_id, r.hours.map((h) => h.day)]), [["west", ["sat"]], ["east", ["sun"]]]);
});

test("when today is a different day for some organizations, the summary says which day it is where", () => {
  const facts = (/** @type {string} */ id, /** @type {string} */ timezone) => ({
    source: `https://${id}.example/services.json`,
    facts: /** @type {import("../src/schema.js").Facts} */ ({
      version: 1, updated: "2026-12-01", timezone,
      org: { id, name: id, address: "1 Main Street", phone: "", website: "", sample: true },
      services: [{
        id: "meals", name: "Meals", category: "food", description: "", eligibility: "", notes: "", languages: ["en"], id_required: false, cost: "free",
        hours: [{ day: "sat", open: "09:00", close: "10:00" }, { day: "sun", open: "09:00", close: "10:00" }],
      }],
    }),
  });
  const now = new Date("2026-12-06T04:30:00Z");
  const split = findServices([facts("west", "America/Los_Angeles"), facts("east", "America/Puerto_Rico")], { day: "today" }, { now, timeZone: "America/Los_Angeles" });
  assert.equal(split.interpreted[0].label, "Today: Saturday in America/Los_Angeles, Sunday in America/Puerto_Rico");
  const same = findServices([facts("west", "America/Los_Angeles"), facts("south", "America/Tijuana")], { day: "tomorrow" }, { now, timeZone: "America/Los_Angeles" });
  assert.equal(same.interpreted[0].label, "Sunday (tomorrow, in America/Los_Angeles)", "one day everywhere keeps the short label");
});

test("the no-ID filter removes services that need ID", async () => {
  const sites = await samples();
  assert.deepEqual(findServices(sites, { query: "flu shots" }, SATURDAY).results.map((r) => r.service_id), ["flu-shots", "walk-in-clinic"]);
  assert.deepEqual(findServices(sites, { query: "flu shots without id" }, SATURDAY).results.map((r) => r.service_id), ["walk-in-clinic"]);
});

test("with no filters every service is listed with all its hours, by organization then service", async () => {
  const out = findServices(await samples(), {}, SATURDAY);
  assert.equal(out.results.length, out.total_services);
  assert.equal(out.total_services, 9);
  assert.deepEqual(out.results.map((r) => r.org_name), [...out.results.map((r) => r.org_name)].sort());
  assert.equal(out.results.find((r) => r.service_id === "showers")?.hours.length, 5);
});

test("when nothing matches, it lists which single filter to drop and how many results that gives", async () => {
  const out = findServices(await samples(), { query: "a clinic on Saturday in Spanish" }, SATURDAY);
  assert.equal(out.results.length, 0);
  assert.deepEqual(out.closest, [
    { without: "category", label: "Health care", count: 3 },
    { without: "day", label: "Saturday", count: 1 },
    { without: "language", label: "Spanish", count: 1 },
  ]);
});

test("a site whose organization is not a sample does not get the fictional-sample note", async () => {
  const [first] = await samples();
  const real = { ...first, facts: { ...first.facts, org: { ...first.facts.org, sample: false } } };
  assert.doesNotMatch(findServices([real], {}, SATURDAY).note, /fictional/);
});

test("a negative reaches its word across on, the and other small words, but not across a comma", () => {
  assert.deepEqual(parseQuery("food, not on Monday").filters, { category: "food" }, "not on Monday is not Monday");
  assert.deepEqual(parseQuery("comida pero no los lunes").filters, { category: "food" }, "no los lunes is not Monday");
  assert.deepEqual(parseQuery("not in Spanish").filters, {}, "not in Spanish is not Spanish");
  assert.deepEqual(parseQuery("I can't come on Monday").filters, {});
  assert.deepEqual(parseQuery("no puedo ir el lunes").filters, {});
  for (const text of ["food, not on Monday", "comida pero no los lunes", "I can't come on Monday"]) {
    assert.ok(parseQuery(text).unread.some((u) => u.kind === "day" && u.reason.startsWith("said with a negative")), text);
  }
  assert.deepEqual(parseQuery("No, I need food on Friday").filters, { category: "food", day: "fri" });
  assert.deepEqual(parseQuery("no, comida el viernes").filters, { category: "food", day: "fri" }, "a no before a comma answers something else");
  assert.deepEqual(parseQuery("no, comida el viernes").unread, []);
  assert.deepEqual(parseQuery("not today, tomorrow I need food").filters, { category: "food", day: "tomorrow" });
});

test("parseQuery reads days in the plural and common ways to say hungry, eat, shower and no ID it used to drop", () => {
  assert.equal(parseQuery("groceries on Saturdays").filters.day, "sat");
  assert.ok(parseQuery("food except on Sundays").unread.some((u) => u.word === "sundays"), "a negated plural day is reported");
  assert.equal(parseQuery("tengo hambre").filters.category, "food");
  assert.equal(parseQuery("necesito comer").filters.category, "food");
  assert.equal(parseQuery("¿Dónde puedo ducharme?").filters.category, "hygiene");
  assert.equal(parseQuery("I need ID-free food").filters.noId, true);
  assert.equal(parseQuery("food without needing ID").filters.noId, true);
  assert.equal(parseQuery("free food").filters.noId, undefined);
});

test("words outside the fixed lists are neither used nor reported, as the find_services description says", async () => {
  const out = findServices(await samples(), { query: "I need diapers for my baby" }, SATURDAY);
  assert.deepEqual(out.interpreted, []);
  assert.deepEqual(out.ignored, [], "diapers and baby are not in any list, so nothing reports them");
  const actions = await readFile(join(ROOT, "site", "site-actions.js"), "utf8");
  assert.match(actions, /words outside its fixed English and Spanish lists are neither used nor reported/);
});

/**
 * A shelter in a time zone, open Friday and Saturday nights from 20:00 to 06:00, published as two openings each.
 * @param {string} timezone
 */
function shelter(timezone, id = "night-shelter") {
  return {
    source: `https://${id}.example/services.json`,
    facts: /** @type {import("../src/schema.js").Facts} */ ({
      version: 1, updated: "2026-12-01", timezone,
      org: { id, name: id, address: "1 Main Street", phone: "", website: "", sample: true },
      services: [{
        id: "beds", name: "Beds", category: "shelter", description: "", eligibility: "", notes: "", languages: ["en"], id_required: false, cost: "free",
        hours: [
          { day: "fri", open: "20:00", close: "24:00" }, { day: "sat", open: "00:00", close: "06:00" },
          { day: "sat", open: "20:00", close: "24:00" }, { day: "sun", open: "00:00", close: "06:00" },
        ],
      }],
    }),
  };
}
const LA = "America/Los_Angeles";
/** @param {import("../src/search.js").SearchOutput} out */
const spans = (out) => out.results.map((r) => r.hours.map((h) => `${h.day} ${h.open}-${h.close_day ?? h.day} ${h.close}`));

test("an overnight opening is shown as one opening, and a day matches it before and after midnight", () => {
  const sites = [shelter(LA)];
  const saturday = findServices(sites, { query: "shelter on Saturday" }, SATURDAY);
  assert.deepEqual(spans(saturday), [["fri 20:00-sat 06:00", "sat 20:00-sun 06:00"]], "Saturday holds the end of Friday night and the start of Saturday night");
  assert.deepEqual(saturday.results[0].hours[0], { day: "fri", day_label: "Friday", open: "20:00", close: "06:00", close_day: "sat", close_day_label: "Saturday" });
  assert.deepEqual(spans(findServices(sites, { query: "shelter on Friday" }, SATURDAY)), [["fri 20:00-sat 06:00"]]);
  assert.deepEqual(spans(findServices(sites, {}, SATURDAY)), [["fri 20:00-sat 06:00", "sat 20:00-sun 06:00"]], "with no day, each night is listed once");
  // Saturday 02:00 in Los Angeles: tonight is still Friday night's stay, and Saturday night is still to come.
  const twoAm = { now: new Date("2026-12-05T10:00:00Z"), timeZone: LA };
  assert.deepEqual(spans(findServices(sites, { query: "a bed tonight" }, twoAm)), [["fri 20:00-sat 06:00", "sat 20:00-sun 06:00"]]);
});

test("open now finds the overnight opening after midnight, in the organization's own time zone", () => {
  const sites = [shelter(LA)];
  const at = (/** @type {string} */ iso, /** @type {string} */ query = "shelter open now") => findServices(sites, { query }, { now: new Date(iso), timeZone: LA });
  const twoAm = at("2026-12-05T10:00:00Z");
  assert.deepEqual(twoAm.interpreted.find((a) => a.filter === "day"), { filter: "day", value: "now", label: "Open now", from: 'your words: "now"' });
  assert.deepEqual(spans(twoAm), [["fri 20:00-sat 06:00"]], "02:00 Saturday is inside Friday night");
  assert.deepEqual(twoAm.ignored, [], "now is used, not reported");
  assert.deepEqual(spans(at("2026-12-05T05:30:00Z")), [["fri 20:00-sat 06:00"]], "21:30 Friday");
  assert.deepEqual(spans(at("2026-12-05T14:00:00Z")), [], "06:00 Saturday is closing time");
  assert.deepEqual(spans(at("2026-12-05T03:59:00Z")), [], "19:59 Friday, before opening");
  assert.deepEqual(spans(at("2026-12-05T04:00:00Z")), [["fri 20:00-sat 06:00"]], "20:00 Friday, opening time");
  assert.deepEqual(spans(at("2026-12-05T10:00:00Z", "¿hay un albergue abierto ahora?")), [["fri 20:00-sat 06:00"]]);
  assert.deepEqual(spans(at("2026-12-05T10:00:00Z", "I need a bed right now")), [["fri 20:00-sat 06:00"]]);
  const none = at("2026-12-05T18:00:00Z");
  assert.deepEqual(none.closest, [{ without: "day", label: "Open now", count: 1 }], "when nothing is open, dropping now is offered");
});

test("open now and tonight on the nights the clocks change", () => {
  const sites = [shelter(LA)];
  const at = (/** @type {string} */ iso, /** @type {string} */ query) => spans(findServices(sites, { query }, { now: new Date(iso), timeZone: LA }));
  // Clocks go back at 02:00 on Sunday 2026-11-01: Saturday night runs 20:00 PDT to 06:00 PST, eleven hours.
  assert.deepEqual(at("2026-11-01T08:30:00Z", "open now"), [["sat 20:00-sun 06:00"]], "the first 01:30");
  assert.deepEqual(at("2026-11-01T09:30:00Z", "open now"), [["sat 20:00-sun 06:00"]], "the second 01:30");
  assert.deepEqual(at("2026-11-01T13:59:00Z", "open now"), [["sat 20:00-sun 06:00"]], "05:59 PST");
  assert.deepEqual(at("2026-11-01T14:00:00Z", "open now"), [], "06:00 PST, closed");
  assert.deepEqual(at("2026-11-01T07:30:00Z", "tonight"), [["sat 20:00-sun 06:00"]], "00:30 Sunday: tonight is Sunday's, which holds the end of Saturday night");
  // Clocks go forward at 02:00 on Sunday 2026-03-08: Saturday night runs 20:00 PST to 06:00 PDT, nine hours.
  assert.deepEqual(at("2026-03-08T10:30:00Z", "open now"), [["sat 20:00-sun 06:00"]], "03:30 PDT");
  assert.deepEqual(at("2026-03-08T12:59:00Z", "open now"), [["sat 20:00-sun 06:00"]], "05:59 PDT");
  assert.deepEqual(at("2026-03-08T13:00:00Z", "open now"), [], "06:00 PDT, closed");
  assert.deepEqual(at("2026-03-08T04:00:00Z", "open now"), [["sat 20:00-sun 06:00"]], "20:00 PST Saturday");
});

test("open now for an organization in another time zone uses its clock, not the help desk's", () => {
  // 05:30Z on Saturday 2026-12-05 is 21:30 Friday in Los Angeles and 00:30 Saturday in New York.
  const now = new Date("2026-12-05T05:30:00Z");
  const sites = [shelter("America/New_York", "east"), shelter("Pacific/Honolulu", "island")];
  const out = findServices(sites, { day: "now" }, { now, timeZone: LA });
  assert.deepEqual(out.results.map((r) => r.org_id), ["east"], "19:30 Friday in Honolulu is before opening");
  assert.deepEqual(spans(out), [["fri 20:00-sat 06:00"]]);
});

test("this evening, esta noche and esta tarde mean today, and the time of day in them is still reported as not searched", () => {
  for (const text of ["un albergue para esta noche", "comida esta tarde", "a shower this evening", "food this afternoon", "a meal this morning", "una ducha esta mañana"]) {
    const parsed = parseQuery(text);
    assert.equal(parsed.filters.day, "today", text);
    assert.equal(parsed.unread.filter((u) => u.kind === "time").length, 1, text);
  }
  assert.equal(parseQuery("comida mañana por la noche").filters.day, undefined, "noche alone sets no day");
});

test("isn't, won't, ni, nada and no sea are negatives too, so none of them is searched as its opposite", () => {
  assert.deepEqual(parseQuery("food that isn't in Spanish").filters, { category: "food" });
  assert.deepEqual(parseQuery("I won't be there Monday, food on Tuesday").filters, { category: "food", day: "tue" });
  assert.deepEqual(parseQuery("ni el lunes ni el martes").filters, {});
  assert.deepEqual(parseQuery("nada de español").filters, {});
  assert.deepEqual(parseQuery("comida que no sea los lunes").filters, { category: "food" });
  assert.deepEqual(parseQuery("I'll be there Monday").filters, { day: "mon" }, "be and there without a negative change nothing");
});

test("ahora, like now, is used as open now and not also reported as a time that was not searched", () => {
  const parsed = parseQuery("¿Hay algún albergue abierto ahora?");
  assert.deepEqual(parsed.filters, { category: "shelter", day: "now" });
  assert.deepEqual(parsed.unread, []);
});

test("parseQuery reads Spanish plural days and Spanish names of every language", () => {
  assert.equal(parseQuery("¿Dónde dan comida los domingos?").filters.day, "sun");
  assert.equal(parseQuery("los sábados").filters.day, "sat");
  const names = {
    chino: "zh", mandarin: "zh", tagalo: "tl", vietnamita: "vi", coreano: "ko", jemer: "km", camboyano: "km", armenio: "hy",
    persa: "fa", arabe: "ar", ruso: "ru", portugues: "pt", "lengua de senas": "asl", "lenguaje de senas": "asl",
  };
  for (const [word, code] of Object.entries(names)) assert.equal(parseQuery(`clínica que hable ${word}`).filters.language, code, word);
  assert.equal(parseQuery("clínica que hable árabe").filters.language, "ar", "accents are removed before matching");
});

test("parseQuery reads evicted, dentist, homeless and a place to sleep", () => {
  const cases = {
    "my landlord is evicting me": "legal",
    "I got evicted": "legal",
    "I need a dentist": "health",
    "dental care": "health",
    "I'm homeless": "shelter",
    "a place to sleep tonight": "shelter",
    "un lugar para dormir": "shelter",
  };
  for (const [text, category] of Object.entries(cases)) assert.equal(parseQuery(text).filters.category, category, text);
});

test("a weekend is reported as two days to search one at a time, never dropped or turned into one day", () => {
  for (const text of ["do you have showers on weekends", "food this weekend", "comida el fin de semana"]) {
    const parsed = parseQuery(text);
    assert.equal(parsed.filters.day, undefined, text);
    assert.deepEqual(parsed.unread.filter((u) => u.kind === "day").map((u) => u.reason), [REASONS.weekend], text);
  }
});

test("a directory that mixes sample and real organizations says only some are samples, and which field tells them apart", async () => {
  const [first, second] = await samples();
  const real = { ...second, facts: { ...second.facts, org: { ...second.facts.org, sample: false } } };
  assert.equal(sampleScope([first, real]), "some");
  assert.equal(sampleScope([first, second]), "all");
  assert.equal(sampleScope([real]), "none");
  assert.equal(sampleScope([]), "none");
  const note = findServices([first, real], {}, SATURDAY).note;
  assert.doesNotMatch(note, /The organizations in this directory are fictional/);
  assert.match(note, /Some organizations in this directory are fictional samples; each result's sample field says which\./);
  assert.match(findServices([first, second], {}, SATURDAY).note, /The organizations in this directory are fictional samples\./);
});

test("words the search could not use are still reported when the field that would replace them cannot be read", () => {
  const words = (/** @type {import("../src/search.js").SearchArgs} */ args) => interpret(args, SATURDAY).ignored.map((i) => `${i.field}:${i.value}`);
  assert.deepEqual(words({ query: "food or clothes", category: "pizza" }), ["category:pizza", "query:clothes"]);
  assert.deepEqual(words({ query: "food or clothes", category: "clothing" }), [], "a valid category replaces the words");
  assert.deepEqual(words({ query: "food on monday or tuesday", day: "funday" }), ["day:funday", "query:tuesday"]);
  assert.deepEqual(words({ query: "food on monday or tuesday", day: "wed" }), []);
  assert.deepEqual(words({ query: "food, not without id" }), ["query:without id"]);
  assert.deepEqual(words({ query: "food, not without id", no_id: "yes" }), ["no_id:yes", "query:without id"]);
  assert.deepEqual(words({ query: "food, not without id", no_id: true }), []);
  assert.deepEqual(words({ query: "food, not without id", no_id: false }), []);
});
