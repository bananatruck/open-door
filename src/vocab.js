// The fixed vocabularies of services.json: categories, days, languages and costs.
// Shared by the validator, the search, the generator and the kit's form.

/** @type {Readonly<Record<string, string>>} */
export const CATEGORIES = Object.freeze({
  food: "Food",
  health: "Health care",
  hygiene: "Showers and laundry",
  clothing: "Clothing",
  shelter: "Shelter",
  legal: "Legal help",
  learning: "Classes and homework help",
});

/** Days in the order a week is shown. */
export const DAYS = Object.freeze(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);

/** @type {Readonly<Record<string, string>>} */
export const DAY_NAMES = Object.freeze({
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
});

/** ISO 639-1 codes an organization can say it serves, with English names. */
/** @type {Readonly<Record<string, string>>} */
export const LANGUAGES = Object.freeze({
  en: "English",
  es: "Spanish",
  zh: "Chinese",
  tl: "Tagalog",
  vi: "Vietnamese",
  ko: "Korean",
  km: "Khmer",
  hy: "Armenian",
  fa: "Persian",
  ar: "Arabic",
  ru: "Russian",
  pt: "Portuguese",
  asl: "American Sign Language",
});

/** @type {Readonly<Record<string, string>>} */
export const COSTS = Object.freeze({
  free: "Free",
  "sliding-scale": "Sliding scale",
  "low-cost": "Low cost",
});

/**
 * @param {Readonly<Record<string, string>>} vocab
 * @param {unknown} key
 * @returns {key is string}
 */
export function isKey(vocab, key) {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(vocab, key);
}
