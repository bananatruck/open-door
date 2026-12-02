// The help desk page: loads the directory, renders search results as cards, publishes the facade
// that site-actions.js exposes to the agent, and boots the agent runtime.
import { loadDirectory } from "./src/directory.js";
import { findServices } from "./src/search.js";
import { CATEGORIES, DAYS, DAY_NAMES, LANGUAGES } from "./src/vocab.js";

/**
 * @typedef {import("./src/search.js").Site} Site
 * @typedef {import("./src/search.js").SearchOutput} SearchOutput
 * @typedef {import("./src/search.js").Result} Result
 */

const base = new URL("./", import.meta.url).href;

/** @type {Site[]} */
let sites = [];
let timeZone = "America/Los_Angeles";
/** @type {Result[]} */
let lastResults = [];

/**
 * Find an element that this page's HTML always contains.
 * @template {Element} T
 * @param {string} selector
 * @param {new () => T} type
 * @returns {T}
 */
function $(selector, type) {
  const el = document.querySelector(selector);
  if (!(el instanceof type)) throw new Error(`Missing ${selector}`);
  return el;
}

/**
 * Create an element with text content and optional attributes. Text is never parsed as HTML.
 * @param {string} tag
 * @param {string} [text]
 * @param {Record<string, string>} [attrs]
 */
function el(tag, text = "", attrs = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** @param {HTMLSelectElement} select @param {Record<string, string>} options */
function fillSelect(select, options) {
  for (const [value, label] of Object.entries(options)) select.append(new Option(label, value));
}

/** @param {Result} r */
function card(r) {
  const article = el("article", "", { class: "card", id: `card-${r.org_id}--${r.service_id}`, tabindex: "-1" });
  const head = el("div", "", { class: "card-head" });
  head.append(el("h3", r.service_name), el("span", r.category_label, { class: "tag" }));
  article.append(head, el("p", r.org_name, { class: "org" }));
  const hours = el("ul", "", { class: "hours", "aria-label": "Opening hours" });
  for (const h of r.hours) hours.append(el("li", `${h.day_label} ${h.open} to ${h.close_day_label ? `${h.close_day_label} ` : ""}${h.close}`));
  article.append(hours);
  const facts = el("ul", "", { class: "facts" });
  facts.append(
    el("li", r.id_required ? "ID needed" : "No ID needed", { class: r.id_required ? "id-yes" : "id-no" }),
    el("li", `Languages: ${r.languages.join(", ")}`),
    el("li", r.cost),
  );
  article.append(facts);
  if (r.eligibility) article.append(el("p", `Who can come: ${r.eligibility}`));
  if (r.notes) article.append(el("p", `Notes: ${r.notes}`));
  const contact = el("p", r.address, { class: "contact" });
  if (r.phone) {
    contact.append(" | ");
    contact.append(el("a", r.phone, { href: `tel:${r.phone.replace(/[^0-9+]/g, "")}` }));
  }
  article.append(contact);
  const source = el("p", "", { class: "source" });
  source.append("Published by the organization, updated ", el("time", r.updated, { datetime: r.updated }), ": ");
  source.append(el("a", "services.json", { href: r.source }), " | ", el("a", "its own site", { href: new URL("./", r.source).href }));
  article.append(source);
  return article;
}

/**
 * Announce one line to screen readers. The results area itself is not a live region, so a search
 * is announced by its summary instead of by reading every card.
 * @param {string} text
 */
function announce(text) {
  $("#results-status", HTMLElement).textContent = text;
}

/** @param {SearchOutput} out @param {"agent" | "form"} by */
function render(out, by) {
  const box = $("#results", HTMLElement);
  box.replaceChildren();
  const summary = el("p", "", { class: "summary" });
  const who = by === "agent" ? "The assistant searched" : "You searched";
  const filters = out.interpreted.map((a) => a.label).join(", ") || "no filters";
  summary.textContent = `${who} for ${filters}: ${out.results.length} of ${out.total_services} services match.`;
  box.append(summary);
  if (out.interpreted.length) {
    const how = el("ul", "", { class: "applied", "aria-label": "Filters applied" });
    for (const a of out.interpreted) how.append(el("li", `${a.label}, from ${a.from}`));
    box.append(how);
  }
  if (out.ignored.length) {
    const unused = el("ul", "", { class: "unused", "aria-label": "Not used in this search" });
    for (const i of out.ignored) unused.append(el("li", `Not used: "${i.value}" (${i.field === "query" ? "" : `the ${i.field} field, `}${i.reason})`));
    box.append(unused);
  }
  for (const r of out.results) box.append(card(r));
  if (!out.results.length) {
    box.append(el("p", "Nothing matches every filter.", { class: "empty" }));
    for (const c of out.closest) box.append(el("p", `Without "${c.label}": ${c.count} ${c.count === 1 ? "service" : "services"}.`, { class: "closest" }));
  }
  box.append(el("p", out.note, { class: "note" }));
  announce(out.results.length ? summary.textContent : `${summary.textContent} Nothing matches every filter.`);
}

/** @param {object} args @param {"agent" | "form"} by */
async function find(args, by) {
  const failure = await ready;
  if (failure) {
    announce(failure);
    return { ok: false, reason: `${failure} There is nothing to search.` };
  }
  const out = findServices(sites, args, { timeZone });
  lastResults = out.results;
  render(out, by);
  return out;
}

/** @param {{ org_id?: unknown, service_id?: unknown }} args */
async function show(args) {
  const failure = await ready;
  if (failure) return { ok: false, reason: failure };
  const target = lastResults.find((r) => (args.org_id === undefined || r.org_id === args.org_id) && (args.service_id === undefined || r.service_id === args.service_id));
  if (!target) return { ok: false, reason: lastResults.length ? "No result has that org_id and service_id. Call website_find_services first." : "There are no results yet. Call website_find_services first." };
  const node = document.getElementById(`card-${target.org_id}--${target.service_id}`);
  if (!node) return { ok: false, reason: "That card is not on the page." };
  for (const other of document.querySelectorAll(".card.highlight")) other.classList.remove("highlight");
  node.classList.add("highlight");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  node.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  announce(`Showing ${target.service_name} at ${target.org_name}.`);
  return { ok: true, shown: `${target.service_name} at ${target.org_name}` };
}

/** @param {import("./src/directory.js").Directory} directory */
function renderOrgs(directory) {
  const list = $("#orgs", HTMLUListElement);
  list.replaceChildren();
  for (const s of directory.sites) {
    const item = el("li");
    item.append(el("a", s.facts.org.name, { href: new URL("./", s.source).href }));
    item.append(` - ${s.facts.services.length} services, updated ${s.facts.updated} - `);
    item.append(el("a", "services.json", { href: s.source }));
    list.append(item);
  }
  const skipped = $("#skipped", HTMLElement);
  skipped.replaceChildren();
  if (directory.skipped.length) {
    skipped.append(el("p", "Skipped, so the help desk never uses them:"));
    const ul = el("ul");
    for (const s of directory.skipped) ul.append(el("li", `${s.url}: ${s.reason}`));
    skipped.append(ul);
  }
}

function setupForm() {
  fillSelect($("#f-category", HTMLSelectElement), CATEGORIES);
  fillSelect($("#f-day", HTMLSelectElement), { now: "Open now", today: "Today", tomorrow: "Tomorrow", ...Object.fromEntries(DAYS.map((d) => [d, DAY_NAMES[d]])) });
  fillSelect($("#f-language", HTMLSelectElement), LANGUAGES);
  const form = $("#search", HTMLFormElement);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    /** @type {Record<string, string | boolean>} */
    const args = {};
    for (const key of ["category", "day", "language"]) {
      const value = data.get(key);
      if (typeof value === "string" && value) args[key] = value;
    }
    if (data.get("no_id")) args.no_id = true;
    void find(args, "form");
  });
}

async function loadAll() {
  const directory = await loadDirectory(new URL("directory.json", base).href);
  sites = directory.sites;
  timeZone = directory.info.timezone;
  $("#desk-name", HTMLElement).textContent = directory.info.name;
  $("#sample-notice", HTMLElement).hidden = !directory.info.sample;
  renderOrgs(directory);
  $("#results", HTMLElement).replaceChildren(el("p", `${sites.length} organizations loaded. Ask the assistant or search to see services.`, { class: "empty" }));
}

async function bootAssistant() {
  const status = $("#assistant-status", HTMLElement);
  try {
    const { boot } = await import(new URL("runtime/index.js", base).href);
    const { engine } = await boot("#agent-app", { originUrl: base, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href });
    // The runtime's message list scrolls; let keyboard users reach it (the runtime files stay unmodified).
    document.querySelector("#ns-msgs")?.setAttribute("tabindex", "0");
    document.querySelector("#ns-msgs")?.setAttribute("aria-label", "Conversation with the assistant");
    const needsKey = !engine.mockLLM && (!engine.byokKey || engine.byokKey === "demo");
    status.textContent = needsKey
      ? "The assistant needs your AI provider key. Add it in AI model settings below, or use the search form."
      : engine.mockLLM
        ? "Assistant connected, running the runtime's scripted demo model (no AI key): its replies start with (mock). Add your own key in AI model settings for a real model."
        : "Assistant connected to your AI provider.";
  } catch (error) {
    status.textContent = "The assistant could not load. The search form still works; it needs no AI.";
    console.error("Assistant startup failed", error);
  }
}

/** @type {any} */ (globalThis).openDoor = {
  find: (/** @type {object} */ args) => find(args, "agent"),
  show,
};
setupForm();
/** Resolves to "" once the directory is loaded, or to the message saying why it could not be. */
const ready = loadAll().then(() => "", (error) => {
  const message = `The directory could not be loaded: ${error instanceof Error ? error.message : String(error)}.`;
  $("#results", HTMLElement).replaceChildren(el("p", message, { class: "empty" }));
  announce(message);
  console.warn(message);
  return message;
});
await bootAssistant();
