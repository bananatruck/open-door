// The kit's model: turns the kit form's plain values into a services.json document, and lists the
// files of the site to download. The page (site/kit/kit.js) only reads the form and shows results.

import { DAYS } from "./vocab.js";
import { nextDay } from "./hours.js";
import { networkName, orgSite } from "./generate.js";
import { LIMITS } from "./schema.js";

/**
 * @typedef {{ open: string, close: string }} DayHours
 * @typedef {{ day: string, slot: number, end: "open" | "close" }} HoursField the form box an opening's time came from:
 *   the day, its first (0) or second (1) opening, and which of the two times
 * @typedef {{
 *   name: string, category: string, description: string, days: Record<string, DayHours | DayHours[]>,
 *   languages: string[], id_required: string, cost: string, eligibility: string, notes: string
 * }} ServiceForm
 * @typedef {{
 *   name: string, id: string, address: string, phone: string, website: string, sample: boolean,
 *   updated: string, timezone: string, services: ServiceForm[]
 * }} KitForm
 */

/**
 * A lowercase id from a name: accents removed, other characters turned into single hyphens.
 * @param {string} name
 * @param {number} [max]
 */
export function slugify(name, max = 48) {
  let slug = name
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[æœßøđłþð]/g, (c) => LETTERS[c] ?? c)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length > max) {
    // Cut at the last whole word: when the character after the cut is a hyphen, the cut already is one.
    const cut = slug.slice(0, max);
    slug = slug[max] === "-" ? cut : cut.replace(/-[^-]*$/, "") || cut;
  }
  return slug;
}

/** Letters that NFD does not split into a base letter and an accent. */
const LETTERS = /** @type {Record<string, string>} */ ({ "æ": "ae", "œ": "oe", "ß": "ss", "ø": "o", "đ": "d", "ł": "l", "þ": "th", "ð": "d" });

/**
 * The services.json document the form describes. It is not validated here: validateFacts does that,
 * so the kit shows the same problems a directory would find.
 * @param {KitForm} form
 */
export function factsFromForm(form) {
  const used = new Set();
  const services = form.services.map((s) => {
    let id = slugify(s.name, LIMITS.idLength) || "service";
    // A repeated name gets -2, -3 and so on, its name cut shorter to leave room so the id still fits.
    for (let n = 2; used.has(id); n++) id = `${slugify(s.name, LIMITS.idLength - `-${n}`.length) || "service"}-${n}`;
    used.add(id);
    const hours = formHours(s.days).map(({ day, open, close }) => ({ day, open, close }));
    return {
      id,
      name: s.name.trim(),
      category: s.category,
      description: s.description.trim(),
      hours,
      languages: [...s.languages],
      id_required: s.id_required === "yes" ? true : s.id_required === "no" ? false : /** @type {unknown} */ (null),
      cost: s.cost,
      eligibility: s.eligibility.trim(),
      notes: s.notes.trim(),
    };
  });
  return {
    version: 1,
    org: {
      id: form.id.trim() || slugify(form.name),
      name: form.name.trim(),
      address: form.address.trim(),
      phone: form.phone.trim(),
      website: form.website.trim(),
      sample: form.sample,
    },
    updated: form.updated,
    timezone: form.timezone,
    services,
  };
}

/**
 * The openings a service's day boxes publish, in week order, each with the box it came from.
 * A time field cannot hold 24:00, so a volunteer enters midnight as 00:00: after an opening time, including
 * 00:00 itself (a day open around the clock), it can only mean the end of that day. A closing time earlier
 * than the opening time is the next morning, published as two openings, until 24:00 and from 00:00 the next
 * day, because each opening in services.json falls within one day. Anything else, including a half-filled
 * day, is passed on as entered for the validator to report.
 * A day may hold one opening or a list of them (the kit has boxes for two).
 * @param {Record<string, DayHours | DayHours[]>} days
 * @returns {Array<{ day: string, open: string, close: string, field: HoursField }>}
 */
export function formHours(days) {
  /** @type {Array<{ day: string, open: string, close: string, field: HoursField }>} */
  const out = [];
  for (const day of DAYS) {
    const entered = days[day];
    for (const [slot, h] of (Array.isArray(entered) ? entered : entered ? [entered] : []).entries()) {
      if (!h.open && !h.close) continue;
      const close = h.close === "00:00" && h.open ? "24:00" : h.close;
      if (h.open && close && close < h.open) {
        out.push({ day, open: h.open, close: "24:00", field: { day, slot, end: "open" } });
        out.push({ day: nextDay(day), open: "00:00", close, field: { day, slot, end: "close" } });
      } else out.push({ day, open: h.open, close, field: { day, slot, end: "open" } });
    }
  }
  return out.sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || a.open.localeCompare(b.open));
}

/**
 * The README that travels in the download.
 * @param {import("./schema.js").Facts} facts
 */
export function readme(facts) {
  const name = networkName(facts.org.id);
  return `${facts.org.name} - agentic website made with the Open Door kit
${"=".repeat(Math.min(78, facts.org.name.length + 45))}

What is in this folder
- index.html: your page. It shows your services as plain text first, and your own assistant below.
- services.json: your facts, in a format directories and other agentic sites can read.
- agent-manifest.json, ${name}.network.json, links.json, agent-mcp.json, .well-known/ and bridge/:
  the files that make this an agentic website under the open agentic web specification.
- site-actions.js, assistant.js, site.css: the page's one website action, the assistant start-up and the styles.
- runtime/: the open agentic web reference runtime, unmodified, under the Apache License 2.0 (runtime/LICENSE.txt).

How to publish it
1. Put every file and folder here, unchanged, on any static web host that serves HTTPS,
   for example GitHub Pages, Netlify or Cloudflare Pages. No server code is needed.
2. Open the address in a browser. Your services show at once. The assistant runs in the visitor's
   browser: without an AI key it uses a scripted demo model, and a visitor can add their own key.
3. Send the address (ending in /) to a directory that uses Open Door, so its help desk can list you.

How to change it
Fill in the kit again with the new facts and publish the new download in place of the old one.
Change the "updated" date each time, so people can see how current your hours are.
`;
}

/**
 * The generated files for the download, without the runtime folder, which the page adds unmodified.
 * @param {import("./schema.js").Facts} facts
 * @param {{ rules: import("./generate.js").TemplateRules, bridgePage: string }} template
 * @returns {import("./generate.js").FileMap}
 */
export function kitFiles(facts, template) {
  return { ...orgSite(facts, template), "README.txt": readme(facts) };
}

/**
 * The ZIP entries of the download: the generated files and the runtime's, all in the organization's folder.
 * The caller passes the id and files as they were at the click, so an edit made while the runtime arrives
 * cannot put two organizations in one archive. A runtime file that cannot be read stops the download, with
 * its HTTP status, or null when the transfer itself failed.
 * @param {string} id
 * @param {Record<string, string>} files
 * @param {string[]} runtimeFiles
 * @param {(file: string) => Promise<Response>} fetchFile
 * @returns {Promise<{ ok: true, entries: Array<{ name: string, data: Uint8Array | string }> } | { ok: false, file: string, status: number | null }>}
 */
export async function downloadEntries(id, files, runtimeFiles, fetchFile) {
  /** @type {Array<{ name: string, data: Uint8Array | string }>} */
  const entries = Object.entries(files).map(([name, data]) => ({ name: `${id}/${name}`, data }));
  for (const file of runtimeFiles) {
    let data;
    try {
      const response = await fetchFile(file);
      if (!response.ok) return { ok: false, file, status: response.status };
      data = new Uint8Array(await response.arrayBuffer());
    } catch {
      return { ok: false, file, status: null };
    }
    entries.push({ name: `${id}/runtime/${file}`, data });
  }
  return { ok: true, entries };
}
