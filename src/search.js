// The deterministic search behind the website action find_services and the plain search form.
// It reads only what each organization published in its services.json: no model is involved,
// so the cards on the page are the organizations' own facts whatever an agent writes in the chat.

import { CATEGORIES, COSTS, DAYS, DAY_NAMES, LANGUAGES, isKey } from "./vocab.js";

/**
 * @typedef {import("./schema.js").Facts} Facts
 * @typedef {{ source: string, facts: Facts }} Site
 * @typedef {{ query?: unknown, category?: unknown, day?: unknown, language?: unknown, no_id?: unknown }} SearchArgs
 * @typedef {{ category?: string, day?: string, language?: string, noId?: boolean }} Filters
 * @typedef {{ filter: "category" | "day" | "language" | "no_id", value: string | boolean, label: string, from: string }} Applied
 * @typedef {{ field: string, value: string, reason: string }} Ignored
 * @typedef {{
 *   org_id: string, org_name: string, service_id: string, service_name: string, category: string,
 *   category_label: string, description: string, hours: { day: string, day_label: string, open: string, close: string }[],
 *   languages: string[], id_required: boolean, cost: string, eligibility: string, notes: string,
 *   address: string, phone: string, website: string, source: string, updated: string, sample: boolean
 * }} Result
 * @typedef {{ without: string, label: string, count: number }} Relaxation
 * @typedef {{ interpreted: Applied[], ignored: Ignored[], results: Result[], total_services: number, closest: Relaxation[], note: string }} SearchOutput
 */

/** Words that name a category, matched as whole words after lowercasing and removing accents. */
const CATEGORY_WORDS = /** @type {Record<string, string[]>} */ ({
  food: ["food", "foods", "grocery", "groceries", "pantry", "meal", "meals", "lunch", "dinner", "breakfast", "eat", "hungry", "produce", "vegetables", "fruit", "comida", "comidas", "alimentos", "despensa", "despensas"],
  health: ["clinic", "doctor", "health", "medical", "nurse", "vaccine", "vaccines", "shot", "shots", "flu", "checkup", "sick", "prescription", "clinica", "clinicas", "medico", "medicos", "doctora", "salud", "vacuna", "vacunas", "enfermera"],
  hygiene: ["shower", "showers", "laundry", "wash", "washer", "hygiene", "bathe", "ducha", "duchas", "lavanderia"],
  clothing: ["clothes", "clothing", "coat", "coats", "jacket", "jackets", "shoes", "ropa", "abrigo", "abrigos", "chaqueta", "chaquetas", "zapatos"],
  shelter: ["shelter", "bed", "beds", "housing", "albergue", "albergues", "refugio", "refugios", "vivienda"],
  legal: ["legal", "lawyer", "eviction", "abogado", "abogados", "desalojo"],
  learning: ["homework", "tutor", "tutoring", "class", "classes", "reading", "tarea", "tareas", "clase", "clases", "tutoria"],
});

const DAY_WORDS = /** @type {Record<string, string[]>} */ ({
  mon: ["monday", "lunes"],
  tue: ["tuesday", "tues", "martes"],
  wed: ["wednesday", "miercoles"],
  thu: ["thursday", "thurs", "jueves"],
  fri: ["friday", "viernes"],
  sat: ["saturday", "sabado"],
  sun: ["sunday", "domingo"],
  today: ["today", "tonight", "hoy"],
  tomorrow: ["tomorrow"],
});

const LANGUAGE_WORDS = /** @type {Record<string, string[]>} */ ({
  en: ["english", "ingles"],
  es: ["spanish", "espanol"],
  zh: ["chinese", "mandarin", "cantonese"],
  tl: ["tagalog", "filipino"],
  vi: ["vietnamese"],
  ko: ["korean"],
  km: ["khmer", "cambodian"],
  hy: ["armenian"],
  fa: ["persian", "farsi"],
  ar: ["arabic"],
  ru: ["russian"],
  pt: ["portuguese"],
  asl: ["asl", "sign language"],
});

const NO_ID = [
  /\b(?:without|no|dont have|do not have|lost|lost my|have no)\s+(?:an?\s+|any\s+|my\s+)?(?:id|ids|identification|papers|documents|license)\b/,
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

/**
 * Read filters from a request in plain words. Only words in the fixed lists count.
 * @param {string} text
 * @returns {{ filters: Filters, words: Record<string, string> }}
 */
export function parseQuery(text) {
  const norm = normalize(text);
  /** @type {Filters} */
  const filters = {};
  /** @type {Record<string, string>} */
  const words = {};
  const category = earliest(norm, CATEGORY_WORDS);
  if (category) [filters.category, words.category] = category;
  const day = earliest(norm, DAY_WORDS);
  if (day) [filters.day, words.day] = day;
  const language = earliest(norm, LANGUAGE_WORDS);
  if (language) [filters.language, words.language] = language;
  for (const pattern of NO_ID) {
    const match = pattern.exec(norm);
    if (match) {
      filters.noId = true;
      words.no_id = match[0].trim();
      break;
    }
  }
  return { filters, words };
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
 * @returns {string | null} a day key, "today" or "tomorrow"
 */
function readDay(value) {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (DAYS.includes(v) || v === "today" || v === "tomorrow") return v;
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

  /**
   * @param {"category" | "day" | "language"} field
   * @param {(value: unknown) => string | null} read
   */
  const pick = (field, read) => {
    const given = args[field];
    if (given !== undefined && given !== null && given !== "") {
      const value = read(given);
      if (value) return { value, from: `the ${field} field` };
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
  if (day) {
    // Tomorrow is the next day of the week, not 24 hours later, which lands on the wrong day
    // on the night the clocks spring forward.
    const today = weekday(clock.now, clock.timeZone);
    const key = day.value === "today" ? today
      : day.value === "tomorrow" ? DAYS[(DAYS.indexOf(today) + 1) % DAYS.length]
        : day.value;
    filters.day = key;
    const relative = day.value === "today" || day.value === "tomorrow" ? ` (${day.value}, in ${clock.timeZone})` : "";
    interpreted.push({ filter: "day", value: key, label: `${DAY_NAMES[key]}${relative}`, from: day.from });
  }
  const language = pick("language", readLanguage);
  if (language) {
    filters.language = language.value;
    interpreted.push({ filter: "language", value: language.value, label: LANGUAGES[language.value], from: language.from });
  }
  if (args.no_id === true) {
    filters.noId = true;
    interpreted.push({ filter: "no_id", value: true, label: "No ID needed", from: "the no_id field" });
  } else if (args.no_id !== undefined && args.no_id !== false && args.no_id !== null) {
    ignored.push({ field: "no_id", value: String(args.no_id), reason: "must be true or false" });
  } else if (args.no_id !== false && parsed.filters.noId) {
    filters.noId = true;
    interpreted.push({ filter: "no_id", value: true, label: "No ID needed", from: `your words: "${parsed.words.no_id}"` });
  }
  return { filters, interpreted, ignored };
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
    for (const service of facts.services) {
      if (filters.category && service.category !== filters.category) continue;
      if (filters.language && !service.languages.includes(filters.language)) continue;
      if (filters.noId && service.id_required) continue;
      const hours = service.hours
        .filter((h) => !filters.day || h.day === filters.day)
        .slice()
        .sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || a.open.localeCompare(b.open));
      if (!hours.length) continue;
      out.push({
        org_id: facts.org.id,
        org_name: facts.org.name,
        service_id: service.id,
        service_name: service.name,
        category: service.category,
        category_label: CATEGORIES[service.category],
        description: service.description,
        hours: hours.map((h) => ({ day: h.day, day_label: DAY_NAMES[h.day], open: h.open, close: h.close })),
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
        first: DAYS.indexOf(hours[0].day) * 1440 + Number(hours[0].open.slice(0, 2)) * 60 + Number(hours[0].open.slice(3)),
      });
    }
  }
  out.sort((a, b) => (filters.day ? a.first - b.first : 0) || a.org_name.localeCompare(b.org_name) || a.service_name.localeCompare(b.service_name));
  return out.map(({ first: _first, ...result }) => result);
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
  const results = match(sites, filters);
  /** @type {Relaxation[]} */
  const closest = [];
  if (!results.length) {
    for (const applied of interpreted) {
      const key = applied.filter === "no_id" ? "noId" : applied.filter;
      const loosened = { ...filters, [key]: undefined };
      const count = match(sites, loosened).length;
      if (count) closest.push({ without: applied.filter, label: applied.label, count });
    }
  }
  const total = sites.reduce((n, s) => n + s.facts.services.length, 0);
  const anySample = sites.some((s) => s.facts.org.sample);
  const note = "Hours and requirements are exactly as each organization published them on its own site, with the date it last updated them. Suggest calling to confirm."
    + (anySample ? " The organizations in this directory are fictional samples." : "");
  return { interpreted, ignored, results, total_services: total, closest, note };
}
