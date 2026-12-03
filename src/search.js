// The deterministic search behind the website action find_services and the plain search form.
// It reads only what each organization published in its services.json: no model is involved,
// so the cards on the page are the organizations' own facts whatever an agent writes in the chat.

import { CATEGORIES, COSTS, DAYS, DAY_NAMES, LANGUAGES, isKey } from "./vocab.js";
import { isOpenAt, localClock, openings } from "./hours.js";
import { minutes } from "./schema.js";

/**
 * @typedef {import("./schema.js").Facts} Facts
 * @typedef {{ source: string, facts: Facts }} Site
 * @typedef {{ query?: unknown, category?: unknown, day?: unknown, language?: unknown, no_id?: unknown }} SearchArgs
 * @typedef {{ category?: string, day?: string, relative?: { day: "today" | "tomorrow", now: Date }, at?: Date, language?: string, noId?: boolean }} Filters
 * @typedef {{
 *   filter: "category" | "day" | "language" | "no_id", value: string | boolean, label: string, from: string,
 *   relative?: "today" | "tomorrow", days_by_zone?: Array<{ day: string, zones: string[] }>
 * }} Applied
 * @typedef {{ field: string, value: string, reason: string }} Ignored
 * @typedef {{
 *   org_id: string, org_name: string, service_id: string, service_name: string, category: string,
 *   category_label: string, description: string,
 *   hours: { day: string, day_label: string, open: string, close: string, close_day?: string, close_day_label?: string }[],
 *   languages: string[], id_required: boolean, cost: string, eligibility: string, notes: string,
 *   address: string, phone: string, website: string, source: string, updated: string, sample: boolean
 * }} Result
 * @typedef {{ without: string, label: string, count: number }} Relaxation
 * @typedef {{ interpreted: Applied[], ignored: Ignored[], results: Result[], total_services: number, closest: Relaxation[], note: string }} SearchOutput
 */

/** Words that name a category, matched as whole words after lowercasing and removing accents. */
const CATEGORY_WORDS = /** @type {Record<string, string[]>} */ ({
  food: ["food", "foods", "grocery", "groceries", "pantry", "meal", "meals", "lunch", "dinner", "breakfast", "eat", "hungry", "produce", "vegetables", "fruit", "comida", "comer", "hambre", "comidas", "alimentos", "despensa", "despensas"],
  health: ["clinic", "doctor", "health", "medical", "nurse", "vaccine", "vaccines", "shot", "shots", "flu", "checkup", "sick", "prescription", "dentist", "dental", "dentista", "clinica", "clinicas", "medico", "medicos", "doctora", "salud", "vacuna", "vacunas", "enfermera"],
  hygiene: ["shower", "showers", "laundry", "wash", "washer", "hygiene", "bathe", "ducha", "duchas", "ducharme", "banarme", "lavanderia"],
  clothing: ["clothes", "clothing", "coat", "coats", "jacket", "jackets", "shoes", "ropa", "abrigo", "abrigos", "chaqueta", "chaquetas", "zapatos"],
  shelter: ["shelter", "bed", "beds", "housing", "homeless", "sleep", "dormir", "sin hogar", "albergue", "albergues", "refugio", "refugios", "vivienda"],
  legal: ["legal", "lawyer", "eviction", "evict", "evicted", "evicting", "landlord", "abogado", "abogados", "desalojo"],
  learning: ["homework", "tutor", "tutoring", "class", "classes", "reading", "tarea", "tareas", "clase", "clases", "tutoria"],
});

const DAY_WORDS = /** @type {Record<string, string[]>} */ ({
  mon: ["monday", "mondays", "lunes"],
  tue: ["tuesday", "tuesdays", "tues", "martes"],
  wed: ["wednesday", "wednesdays", "miercoles"],
  thu: ["thursday", "thursdays", "thurs", "jueves"],
  fri: ["friday", "fridays", "viernes"],
  sat: ["saturday", "saturdays", "sabado", "sabados"],
  sun: ["sunday", "sundays", "domingo", "domingos"],
  today: ["today", "tonight", "hoy", "this morning", "this afternoon", "this evening", "esta manana", "esta tarde", "esta noche"],
  tomorrow: ["tomorrow"],
  now: ["now", "ahora"],
});

const LANGUAGE_WORDS = /** @type {Record<string, string[]>} */ ({
  en: ["english", "ingles"],
  es: ["spanish", "espanol"],
  zh: ["chinese", "mandarin", "cantonese", "chino", "cantones"],
  tl: ["tagalog", "filipino", "tagalo"],
  vi: ["vietnamese", "vietnamita"],
  ko: ["korean", "coreano"],
  km: ["khmer", "cambodian", "jemer", "camboyano"],
  hy: ["armenian", "armenio"],
  fa: ["persian", "farsi", "persa"],
  ar: ["arabic", "arabe"],
  ru: ["russian", "ruso"],
  pt: ["portuguese", "portugues"],
  asl: ["asl", "sign language", "lengua de senas", "lenguaje de senas"],
});

const NO_ID = [
  /\b(?:without|without needing|no|dont have|do not have|lost|lost my|have no)\s+(?:an?\s+|any\s+|my\s+)?(?:id|ids|identification|papers|documents|license)\b/,
  /\bid free\b/,
  /\b(?:sin|no tengo)\s+(?:identificacion|id|papeles|documentos)\b/,
];

/**
 * Lowercase, strip accents and apostrophes, and collapse everything else that is not a letter or digit into spaces.
 * @param {string} text
 */
export function normalize(text) {
  return ` ${text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
}

/**
 * The earliest whole-word match in text among the lists, as [key, word, index].
 * @param {string} norm normalized text with a space at each end
 * @param {Record<string, string[]>} lists
 * @returns {[string, string] | null}
 */
function earliest(norm, lists) {
  /** @type {[string, string, number] | null} */
  let best = null;
  for (const [key, words] of Object.entries(lists)) {
    for (const word of words) {
      const at = norm.indexOf(` ${word} `);
      if (at >= 0 && (best === null || at < best[2])) best = [key, word, at];
    }
  }
  return best ? [best[0], best[1]] : null;
}

/** Words that turn a later word into its opposite: "not Spanish", "sin papeles" is handled by NO_ID. */
const NEGATORS = new Set(["not", "no", "except", "nor", "never", "dont", "doesnt", "cant", "isnt", "arent", "wont", "without", "sin", "excepto", "ni", "nada"]);
/**
 * Words a negator still applies through, up to four of them: verbs ("don't speak Spanish", "no hablo inglés",
 * "can't come on Monday", "no puedo ir el lunes") and the small words before a day or a language
 * ("not on Monday", "no los lunes", "not in Spanish"). A comma or other punctuation ends the reach.
 */
const NEGATED_THROUGH = new Set([
  "speak", "need", "want", "like", "go", "come", "get", "hablo", "habla", "necesito", "quiero", "puedo", "ir", "venir",
  "be", "there", "sea", "ser", "estar",
  "on", "in", "at", "the", "a", "an", "any", "el", "la", "los", "las", "en", "un", "una", "de",
]);
/** Stands for clause punctuation in the text parseQuery reads, so a negative does not reach past it. */
const CLAUSE = "|";
/** Times the search cannot filter by, since it lists every opening on a day. */
const TIME_WORDS = ["morning", "afternoon", "evening", "night", "noon", "midday", "late", "early", "tarde", "noche"];
/** Why a word or field was not used, by code. The page shows each in its own language by this code. */
export const REASONS = Object.freeze({
  negated: "said with a negative, so it is not used as a filter",
  second_category: "only one kind of help is searched at a time; search again for it",
  second_day: "only one day is searched at a time; search again for it",
  second_language: "only one language is searched at a time; search again for it",
  time: "times of day are not searched; every opening that day is listed",
  manana: "can mean tomorrow or morning, so no day was set from it",
  weekend: "is two days; search for Saturday, then for Sunday",
  not_boolean: "must be true or false",
});

/**
 * Every whole-word match in text among the lists, in the order they appear, as [key, word, index].
 * @param {string} norm normalized text with a space at each end
 * @param {Record<string, string[]>} lists
 * @returns {Array<[string, string, number]>}
 */
function allMatches(norm, lists) {
  /** @type {Array<[string, string, number]>} */
  const found = [];
  for (const [key, words] of Object.entries(lists)) {
    for (const word of words) {
      for (let at = norm.indexOf(` ${word} `); at >= 0; at = norm.indexOf(` ${word} `, at + 1)) found.push([key, word, at]);
    }
  }
  return found.sort((a, b) => a[2] - b[2]);
}

/**
 * Whether the word starting at index is negated: a negator comes before it in the same clause, with at
 * most four words of NEGATED_THROUGH in between.
 * @param {string} norm
 * @param {number} at index of the space before the word
 */
function negated(norm, at) {
  const before = norm.slice(0, at).trim().split(" ").reverse();
  for (const [i, word] of before.entries()) {
    if (NEGATORS.has(word)) return true;
    if (i >= 4 || !NEGATED_THROUGH.has(word)) return false;
  }
  return false;
}

/**
 * normalize, keeping clause punctuation as a CLAUSE token that matches no word.
 * @param {string} text
 */
function normalizeClauses(text) {
  const clauses = text.split(/[,.;:!?¿¡()]+/).map((clause) => normalize(clause).trim()).filter(Boolean);
  return ` ${clauses.join(` ${CLAUSE} `)} `;
}

/**
 * Read filters from a request in plain words. Only words in the fixed lists count. Words the search
 * recognizes but cannot use (a negated filter, a second kind of help or day, a time of day) are
 * listed in unread, so the visitor is told instead of the words being dropped or turned around.
 * @param {string} text
 * @returns {{ filters: Filters, words: Record<string, string>, unread: Array<{ kind: string, word: string, reason: string }> }}
 */
export function parseQuery(text) {
  const norm = normalizeClauses(text);
  /** @type {Filters} */
  const filters = {};
  /** @type {Record<string, string>} */
  const words = {};
  /** @type {Array<{ kind: string, word: string, reason: string, at: number }>} */
  const unread = [];
  /** @type {Array<["category" | "day" | "language", Record<string, string[]>]>} */
  const kinds = [["category", CATEGORY_WORDS], ["day", DAY_WORDS], ["language", LANGUAGE_WORDS]];
  for (const [kind, lists] of kinds) {
    for (const [key, word, at] of allMatches(norm, lists)) {
      if (negated(norm, at)) unread.push({ kind, word, reason: REASONS.negated, at });
      else if (filters[kind] === undefined) {
        /** @type {Record<string, string>} */ (filters)[kind] = key;
        words[kind] = word;
      } else if (filters[kind] !== key && !unread.some((u) => u.kind === kind && u.word === word)) {
        unread.push({ kind, word, reason: REASONS[/** @type {"second_category" | "second_day" | "second_language"} */ (`second_${kind}`)], at });
      }
    }
  }
  for (const [, word, at] of allMatches(norm, { weekend: ["weekend", "weekends", "fin de semana", "fines de semana"] })) {
    unread.push({ kind: "day", word, reason: negated(norm, at) ? REASONS.negated : REASONS.weekend, at });
  }
  for (const pattern of NO_ID) {
    const match = pattern.exec(norm);
    if (!match) continue;
    if (negated(norm, match.index)) unread.push({ kind: "no_id", word: match[0].trim(), reason: REASONS.negated, at: match.index });
    else {
      filters.noId = true;
      words.no_id = match[0].trim();
    }
    break;
  }
  for (const [word, at] of allMatches(norm, { time: TIME_WORDS }).map(([, w, i]) => /** @type {const} */ ([w, i]))) {
    if (!unread.some((u) => u.word === word)) unread.push({ kind: "time", word, reason: REASONS.time, at });
  }
  for (const [, , at] of allMatches(norm, { manana: ["manana"] })) {
    // "esta mañana" is this morning: today, read above, with a time of day the search does not use.
    if (norm.slice(0, at).endsWith(" esta")) unread.push({ kind: "time", word: "mañana", reason: REASONS.time, at });
    else unread.push({ kind: "day", word: "mañana", reason: REASONS.manana, at });
  }
  unread.sort((a, b) => a.at - b.at);
  return { filters, words, unread: unread.map(({ kind, word, reason }) => ({ kind, word, reason })) };
}

/**
 * The day of the week of a moment in a time zone, as a key of DAYS.
 * @param {Date} now
 * @param {string} timeZone
 */
export function weekday(now, timeZone) {
  const short = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone }).format(now).toLowerCase();
  const key = short.slice(0, 3);
  if (!DAYS.includes(key)) throw new Error(`Unexpected weekday ${short}`);
  return key;
}

/**
 * The day of the week that today or tomorrow is in a time zone. Tomorrow is the next day of the week,
 * not 24 hours later, which lands on the wrong day on the nights the clocks change.
 * @param {"today" | "tomorrow"} which
 * @param {Date} now
 * @param {string} timeZone
 */
export function relativeDay(which, now, timeZone) {
  const today = weekday(now, timeZone);
  return which === "today" ? today : DAYS[(DAYS.indexOf(today) + 1) % DAYS.length];
}

/**
 * @param {unknown} value
 * @returns {string | null} a category key
 */
function readCategory(value) {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (isKey(CATEGORIES, v)) return v;
  const byLabel = Object.entries(CATEGORIES).find(([, label]) => label.toLowerCase() === v);
  return byLabel ? byLabel[0] : earliest(normalize(v), CATEGORY_WORDS)?.[0] ?? null;
}

/**
 * @param {unknown} value
 * @returns {string | null} a day key, "today", "tomorrow" or "now"
 */
function readDay(value) {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (DAYS.includes(v) || v === "today" || v === "tomorrow" || v === "now") return v;
  return earliest(normalize(v), DAY_WORDS)?.[0] ?? null;
}

/**
 * @param {unknown} value
 * @returns {string | null} a language code
 */
function readLanguage(value) {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (isKey(LANGUAGES, v)) return v;
  return earliest(normalize(v), LANGUAGE_WORDS)?.[0] ?? null;
}

/**
 * Turn the action's arguments into filters. A field the caller set wins over the same filter read from
 * the plain-words query; a field that cannot be read is reported, never guessed.
 * @param {SearchArgs} args
 * @param {{ now: Date, timeZone: string }} clock
 */
export function interpret(args, clock) {
  /** @type {Applied[]} */
  const interpreted = [];
  /** @type {Ignored[]} */
  const ignored = [];
  /** @type {Filters} */
  const filters = {};
  const query = typeof args.query === "string" ? args.query : "";
  const parsed = parseQuery(query);
  /** The filters a field the caller set, and that could be read, decides instead of the words. */
  const replaced = new Set();
  if (args.no_id === true || args.no_id === false) replaced.add("no_id");

  /**
   * @param {"category" | "day" | "language"} field
   * @param {(value: unknown) => string | null} read
   */
  const pick = (field, read) => {
    const given = args[field];
    if (given !== undefined && given !== null && given !== "") {
      const value = read(given);
      if (value) {
        replaced.add(field);
        return { value, from: `the ${field} field` };
      }
      ignored.push({ field, value: String(given), reason: `not a known ${field}` });
    }
    const fromQuery = parsed.filters[field];
    return fromQuery ? { value: fromQuery, from: `your words: "${parsed.words[field]}"` } : null;
  };

  const category = pick("category", readCategory);
  if (category) {
    filters.category = category.value;
    interpreted.push({ filter: "category", value: category.value, label: CATEGORIES[category.value], from: category.from });
  }
  const day = pick("day", readDay);
  if (day?.value === "now") {
    // Open at this moment, on each organization's own clock, including the hours after midnight of a night.
    filters.at = clock.now;
    interpreted.push({ filter: "day", value: "now", label: "Open now", from: day.from });
  } else if (day) {
    const isRelative = day.value === "today" || day.value === "tomorrow";
    const key = isRelative ? relativeDay(/** @type {"today" | "tomorrow"} */ (day.value), clock.now, clock.timeZone) : day.value;
    filters.day = key;
    // Each organization's today is resolved again in its own time zone when the services are matched.
    if (isRelative) filters.relative = { day: /** @type {"today" | "tomorrow"} */ (day.value), now: clock.now };
    const relative = day.value === "today" || day.value === "tomorrow" ? ` (${day.value}, in ${clock.timeZone})` : "";
    interpreted.push({ filter: "day", value: key, label: `${DAY_NAMES[key]}${relative}`, from: day.from, ...(isRelative ? { relative: /** @type {"today" | "tomorrow"} */ (day.value) } : {}) });
  }
  const language = pick("language", readLanguage);
  if (language) {
    filters.language = language.value;
    interpreted.push({ filter: "language", value: language.value, label: LANGUAGES[language.value], from: language.from });
  }
  // What the words said but the search could not use, unless a field the caller set, and that could be
  // read, replaced it. A field that cannot be read replaces nothing, so the words are still reported.
  const unread = parsed.unread.filter((u) => !replaced.has(u.kind)).map((u) => ({ field: "query", value: u.word, reason: u.reason }));
  if (args.no_id === true) {
    filters.noId = true;
    interpreted.push({ filter: "no_id", value: true, label: "No ID needed", from: "the no_id field" });
  } else if (args.no_id !== undefined && args.no_id !== false && args.no_id !== null) {
    ignored.push({ field: "no_id", value: String(args.no_id), reason: REASONS.not_boolean });
  } else if (args.no_id !== false && parsed.filters.noId) {
    filters.noId = true;
    interpreted.push({ filter: "no_id", value: true, label: "No ID needed", from: `your words: "${parsed.words.no_id}"` });
  }
  return { filters, interpreted, ignored: [...ignored, ...unread] };
}

/**
 * @param {Site[]} sites
 * @param {Filters} filters
 * @returns {Result[]}
 */
export function match(sites, filters) {
  /** @type {Array<Result & { first: number }>} */
  const out = [];
  for (const { source, facts } of sites) {
    const day = filters.relative ? relativeDay(filters.relative.day, filters.relative.now, facts.timezone) : filters.day;
    const clock = filters.at ? localClock(filters.at, facts.timezone) : null;
    /** Whether a published opening (one day's part of an opening) is what the visitor asked for. */
    const wanted = (/** @type {import("./schema.js").Hours} */ part) => (clock ? isOpenAt(part, clock) : !day || part.day === day);
    for (const service of facts.services) {
      if (filters.category && service.category !== filters.category) continue;
      if (filters.language && !service.languages.includes(filters.language)) continue;
      if (filters.noId && service.id_required) continue;
      // An overnight opening is shown whole when either of its days, or the time now, falls in it.
      const hours = openings(service.hours).filter((o) => o.parts.some(wanted));
      if (!hours.length) continue;
      const starts = hours.flatMap((o) => o.parts.filter(wanted)).map((p) => DAYS.indexOf(p.day) * 1440 + minutes(p.open));
      out.push({
        org_id: facts.org.id,
        org_name: facts.org.name,
        service_id: service.id,
        service_name: service.name,
        category: service.category,
        category_label: CATEGORIES[service.category],
        description: service.description,
        hours: hours.map((h) => ({
          day: h.day, day_label: DAY_NAMES[h.day], open: h.open, close: h.close,
          ...(h.close_day ? { close_day: h.close_day, close_day_label: DAY_NAMES[h.close_day] } : {}),
        })),
        languages: service.languages.map((code) => LANGUAGES[code]),
        id_required: service.id_required,
        cost: COSTS[service.cost],
        eligibility: service.eligibility,
        notes: service.notes,
        address: facts.org.address,
        phone: facts.org.phone,
        website: facts.org.website,
        source,
        updated: facts.updated,
        sample: facts.org.sample,
        first: Math.min(...starts),
      });
    }
  }
  out.sort((a, b) => (filters.day || filters.at ? a.first - b.first : 0) || a.org_name.localeCompare(b.org_name) || a.service_name.localeCompare(b.service_name));
  return out.map(({ first: _first, ...result }) => result);
}

/**
 * Whether every organization, only some, or none is a fictional sample. A directory may mix them, so a
 * real organization is never called a sample because another one is.
 * @param {Site[]} sites
 * @returns {"all" | "some" | "none"}
 */
export function sampleScope(sites) {
  const samples = sites.filter((s) => s.facts.org.sample).length;
  return samples === 0 ? "none" : samples === sites.length ? "all" : "some";
}

/**
 * Search the published services.
 * @param {Site[]} sites
 * @param {SearchArgs} args
 * @param {{ now?: Date, timeZone?: string }} [options]
 * @returns {SearchOutput}
 */
export function findServices(sites, args, options = {}) {
  const clock = { now: options.now ?? new Date(), timeZone: options.timeZone ?? "America/Los_Angeles" };
  const { filters, interpreted, ignored } = interpret(args ?? {}, clock);
  const relative = filters.relative;
  if (relative) {
    // Each organization's today is its own; when that is not one day for all of them, say which day it is where.
    /** @type {Map<string, string[]>} */
    const zonesByDay = new Map();
    for (const zone of new Set([clock.timeZone, ...sites.map((s) => s.facts.timezone)])) {
      const key = relativeDay(relative.day, relative.now, zone);
      zonesByDay.set(key, [...(zonesByDay.get(key) ?? []), zone]);
    }
    const applied = interpreted.find((a) => a.filter === "day");
    if (applied) applied.days_by_zone = [...zonesByDay].map(([day, zones]) => ({ day, zones }));
    if (zonesByDay.size > 1 && applied) {
      const which = relative.day === "today" ? "Today" : "Tomorrow";
      applied.label = `${which}: ${[...zonesByDay].map(([key, zones]) => `${DAY_NAMES[key]} in ${zones.join(" and ")}`).join(", ")}`;
    }
  }
  const results = match(sites, filters);
  /** @type {Relaxation[]} */
  const closest = [];
  if (!results.length) {
    for (const applied of interpreted) {
      const key = applied.filter === "no_id" ? "noId" : applied.filter;
      const loosened = { ...filters, [key]: undefined, ...(key === "day" ? { relative: undefined, at: undefined } : {}) };
      const count = match(sites, loosened).length;
      if (count) closest.push({ without: applied.filter, label: applied.label, count });
    }
  }
  const total = sites.reduce((n, s) => n + s.facts.services.length, 0);
  const scope = sampleScope(sites);
  const note = "Hours and requirements are exactly as each organization published them on its own site, with the date it last updated them. Suggest calling to confirm."
    + (scope === "all" ? " The organizations in this directory are fictional samples." : "")
    + (scope === "some" ? " Some organizations in this directory are fictional samples; each result's sample field says which." : "");
  return { interpreted, ignored, results, total_services: total, closest, note };
}
