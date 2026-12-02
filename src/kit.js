// The kit's model: turns the kit form's plain values into a services.json document, and lists the
// files of the site to download. The page (site/kit/kit.js) only reads the form and shows results.

import { DAYS } from "./vocab.js";
import { networkName, orgSite } from "./generate.js";

/**
 * @typedef {{ open: string, close: string }} DayHours
 * @typedef {{
 *   name: string, category: string, description: string, days: Record<string, DayHours>,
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
    const base = slugify(s.name) || "service";
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    const hours = [];
    for (const day of DAYS) {
      const h = s.days[day];
      if (!h || (!h.open && !h.close)) continue;
      // A time field cannot hold 24:00, so a volunteer enters midnight as 00:00. After an opening time,
      // including 00:00 itself (a day open around the clock), it can only mean the end of that day.
      const close = h.close === "00:00" && h.open ? "24:00" : h.close;
      hours.push({ day, open: h.open, close });
    }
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
