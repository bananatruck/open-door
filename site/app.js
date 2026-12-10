// The help desk page: loads the directory, renders search results as cards, publishes the facade
// that site-actions.js exposes to the agent, and boots the agent runtime.
import { loadDirectory } from "./src/directory.js";
import { REASONS, findServices, sampleScope } from "./src/search.js";
import { CATEGORIES, COSTS, DAYS, LANGUAGES } from "./src/vocab.js";
import { LANGS, loadLang, saveLang, translate } from "./i18n.js";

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

/** The page's language, kept for the visit (this tab) so a reload or the next page keeps it. */
let lang = loadLang();
/** @param {string} key @param {Record<string, string | number>} [vars] */
const t = (key, vars) => translate(lang, key, vars);
/** @param {string} text */
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** What the page shows, kept so a change of language can show it again in the other language. */
/** @type {{ out: SearchOutput, by: "agent" | "form" } | null} */
let lastSearch = null;
/** @type {import("./src/directory.js").Directory | null} */
let lastDirectory = null;
/** @type {{ key: string, vars?: Record<string, string | number> }} */
let resultsMessage = { key: "loading" };
let assistantKey = "assistant_connecting";
let lastShown = "";
/** The partner network each listed site publishes, by site address, read from this site's own network file. */
/** @type {Map<string, string>} */
const partnerNetworks = new Map();
/** What this site publishes for agents, read from its agent-manifest.json; null until read, false if it could not be. */
/** @type {{ actions: string[], files: string[] } | null | false} */
let published = null;
/** "person" shows the page as a visitor sees it; "agent" marks every place an agent can act on it. */
let view = "person";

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

/** Refill a select after its first, empty option, keeping the chosen value. @param {HTMLSelectElement} select @param {Record<string, string>} options */
function fillSelect(select, options) {
  const chosen = select.value;
  while (select.options.length > 1) select.remove(1);
  for (const [value, label] of Object.entries(options)) select.append(new Option(label, value));
  select.value = chosen;
}

/** Cost keys by the label a result carries. */
const COST_KEYS = /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(COSTS).map(([key, label]) => [label, key])));

/** @param {string} key */
const dayName = (key) => t(`day_${key}`);

/**
 * The label of an applied filter in the page's language, from its filter and value.
 * @param {import("./src/search.js").Applied} a
 */
function filterLabel(a) {
  if (a.filter === "category") return t(`cat_${a.value}`);
  if (a.filter === "language") return cap(t(`lang_${a.value}`));
  if (a.filter === "no_id") return t("no_id");
  if (a.value === "now") return t("open_now");
  if (a.relative && a.days_by_zone) {
    const which = t(a.relative);
    if (a.days_by_zone.length > 1) {
      const days = a.days_by_zone.map((d) => t("day_in_zones", { day: dayName(d.day), zones: d.zones.join(t("and")) })).join(", ");
      return t("relative_split", { which, days });
    }
    return cap(t("relative_day", { day: dayName(String(a.value)), which: t(`${a.relative}_lower`), zone: timeZone }));
  }
  return cap(dayName(String(a.value)));
}

/** @param {string} from */
function fromText(from) {
  const words = /^your words: "(.*)"$/.exec(from);
  if (words) return t("from_words", { words: words[1] });
  const field = /^the (\w+) field$/.exec(from);
  return field ? t("from_field", { field: field[1] }) : from;
}

/** @param {import("./src/search.js").Ignored} i */
function reasonText(i) {
  const code = Object.entries(REASONS).find(([, text]) => text === i.reason)?.[0];
  if (code) return t(`reason_${code}`);
  return /^not a known /.test(i.reason) ? t("reason_unknown", { field: i.field }) : i.reason;
}

/** @param {Result} r */
function card(r) {
  const article = el("article", "", { class: "card", id: `card-${r.org_id}--${r.service_id}`, tabindex: "-1" });
  const head = el("div", "", { class: "card-head" });
  head.append(el("h3", r.service_name), el("span", t(`cat_${r.category}`), { class: "tag" }));
  article.append(head, el("p", r.org_name, { class: "org" }));
  const hours = el("ul", "", { class: "hours", "aria-label": t("hours_label") });
  for (const h of r.hours) {
    const vars = { day: dayName(h.day), open: h.open, close: h.close, close_day: h.close_day ? dayName(h.close_day) : "" };
    hours.append(el("li", cap(t(h.close_day ? "hours_night" : "hours", vars))));
  }
  article.append(hours);
  const facts = el("ul", "", { class: "facts" });
  const codes = Object.entries(LANGUAGES).filter(([, name]) => r.languages.includes(name)).map(([code]) => code);
  facts.append(
    el("li", r.id_required ? t("id_needed") : t("no_id"), { class: r.id_required ? "id-yes" : "id-no" }),
    el("li", t("languages", { list: codes.map((c) => t(`lang_${c}`)).join(", ") })),
    el("li", t(`cost_${COST_KEYS[r.cost] ?? ""}`)),
  );
  article.append(facts);
  if (r.eligibility) article.append(el("p", t("who_can_come", { text: r.eligibility })));
  if (r.notes) article.append(el("p", t("notes", { text: r.notes })));
  const contact = el("p", r.address, { class: "contact" });
  if (r.phone) {
    contact.append(" | ");
    contact.append(el("a", r.phone, { href: `tel:${r.phone.replace(/[^0-9+]/g, "")}` }));
  }
  article.append(contact);
  const source = el("p", "", { class: "source" });
  source.append(t("published"), el("time", r.updated, { datetime: r.updated }), ": ");
  source.append(el("a", "services.json", { href: r.source }), " | ", el("a", t("its_own_site"), { href: new URL("./", r.source).href }));
  article.append(source);
  const note = el("p", "", { class: "agent-note" });
  note.append(el("code", "website_show_service"), t("agent_card"), el("code", `org_id ${r.org_id}`), " ", el("code", `service_id ${r.service_id}`));
  article.append(note);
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

/** The results area's message before any search: loading, loaded, or why the directory could not be loaded. */
function messageNode() {
  const failed = resultsMessage.key === "directory_failed";
  return el("p", t(resultsMessage.key, resultsMessage.vars), { class: failed ? "empty error" : "empty" });
}

/** @param {SearchOutput} out @param {"agent" | "form"} by */
function render(out, by) {
  const box = $("#results", HTMLElement);
  box.replaceChildren();
  const summary = el("p", "", { class: "summary" });
  const who = by === "agent" ? t("searched_agent") : t("searched_form");
  const filters = out.interpreted.map(filterLabel).join(", ") || t("no_filters");
  summary.textContent = t("summary", { who, filters, count: out.results.length, total: out.total_services });
  box.append(summary);
  if (out.interpreted.length) {
    const how = el("ul", "", { class: "applied", "aria-label": t("filters_applied") });
    for (const a of out.interpreted) how.append(el("li", t("applied", { label: filterLabel(a), from: fromText(a.from) })));
    box.append(how);
  }
  if (out.ignored.length) {
    const unused = el("ul", "", { class: "unused", "aria-label": t("not_used_list") });
    for (const i of out.ignored) unused.append(el("li", t(i.field === "query" ? "not_used" : "not_used_field", { value: i.value, field: i.field, reason: reasonText(i) })));
    box.append(unused);
  }
  for (const r of out.results) box.append(card(r));
  if (!out.results.length) {
    box.append(el("p", t("nothing"), { class: "empty" }));
    for (const c of out.closest) {
      const applied = out.interpreted.find((a) => a.filter === c.without);
      box.append(el("p", t(c.count === 1 ? "without_one" : "without_other", { label: applied ? filterLabel(applied) : c.label, count: c.count }), { class: "closest" }));
    }
  }
  const scope = sampleScope(sites);
  const samples = sites.filter((s) => s.facts.org.sample).map((s) => s.facts.org.name).join(", ");
  const sampleNote = scope === "all" ? t("note_sample") : scope === "some" ? t("note_sample_some", { names: samples }) : "";
  box.append(el("p", t("note") + sampleNote, { class: "note" }));
  announce(out.results.length ? summary.textContent : `${summary.textContent} ${t("nothing")}`);
}

/** @param {object} args @param {"agent" | "form"} by */
async function find(args, by) {
  const failure = await ready;
  if (failure) {
    announce(t(resultsMessage.key, resultsMessage.vars));
    return { ok: false, reason: `${failure} There is nothing to search.` };
  }
  const out = findServices(sites, args, { timeZone });
  lastResults = out.results;
  lastSearch = { out, by };
  lastShown = "";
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
  lastShown = node.id;
  announce(t("showing", { service: target.service_name, org: target.org_name }));
  return { ok: true, shown: `${target.service_name} at ${target.org_name}` };
}

/** @param {import("./src/directory.js").Directory} directory */
function renderOrgs(directory) {
  const list = $("#orgs", HTMLUListElement);
  list.replaceChildren();
  for (const s of directory.sites) {
    const item = el("li");
    item.append(el("a", s.facts.org.name, { href: new URL("./", s.source).href }));
    item.append(t("org_line", { count: s.facts.services.length, date: s.facts.updated }));
    item.append(el("a", "services.json", { href: s.source }));
    const network = partnerNetworks.get(new URL("./", s.source).href);
    if (network) {
      item.classList.add("agent-mark");
      const note = el("p", "", { class: "agent-note" });
      note.append(el("code", network), t("agent_org"));
      item.append(note);
    }
    list.append(item);
  }
  const skipped = $("#skipped", HTMLElement);
  skipped.replaceChildren();
  if (directory.skipped.length) {
    skipped.append(el("p", t("skipped")));
    const ul = el("ul");
    for (const s of directory.skipped) ul.append(el("li", `${s.url}: ${skipText(s.reason)}`));
    skipped.append(ul);
  }
}

/** A skipped site's reason in the page's language; the details stay as the site or the validator gave them. @param {string} reason */
function skipText(reason) {
  /** @type {Array<[RegExp, (m: RegExpExecArray) => string]>} */
  const forms = [
    [/^the site address must be https/, () => t("skip_address")],
    [/^services\.json does not validate: (.*)$/s, (m) => t("skip_invalid", { detail: m[1] })],
    [/^services\.json could not be read: (.*)$/s, (m) => t("skip_unreadable", { detail: m[1] })],
    [/^its organization id (\S+) is already listed/, (m) => t("skip_duplicate", { id: m[1] })],
  ];
  for (const [pattern, text] of forms) {
    const m = pattern.exec(reason);
    if (m) return text(m);
  }
  return reason;
}

function fillSelects() {
  fillSelect($("#f-category", HTMLSelectElement), Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, t(`cat_${k}`)])));
  fillSelect($("#f-day", HTMLSelectElement), { now: t("open_now"), today: t("today"), tomorrow: t("tomorrow"), ...Object.fromEntries(DAYS.map((d) => [d, cap(dayName(d))])) });
  fillSelect($("#f-language", HTMLSelectElement), Object.fromEntries(Object.keys(LANGUAGES).map((k) => [k, cap(t(`lang_${k}`))])));
}

/** Show the page in the chosen language: its own text, the form, and whatever it shows now. @param {string} next */
function setLanguage(next) {
  lang = LANGS.includes(next) ? next : "en";
  saveLang(lang);
  document.documentElement.lang = lang;
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.getAttribute("data-i18n") ?? "");
  for (const node of document.querySelectorAll("[data-i18n-label]")) node.setAttribute("aria-label", t(node.getAttribute("data-i18n-label") ?? ""));
  $("#assistant-lang", HTMLElement).hidden = !t("assistant_english");
  for (const button of document.querySelectorAll(".lang-switch button")) button.setAttribute("aria-pressed", String(button.getAttribute("data-lang") === lang));
  fillSelects();
  $("#assistant-status", HTMLElement).textContent = t(assistantKey);
  setView(view);
  renderPublished();
  renderLanding();
  if (lastDirectory) renderOrgs(lastDirectory);
  if (lastSearch) {
    render(lastSearch.out, lastSearch.by);
    if (lastShown) document.getElementById(lastShown)?.classList.add("highlight");
  } else $("#results", HTMLElement).replaceChildren(messageNode());
}

/**
 * Show the page as a person sees it or mark where an agent can act on it. Both views have the same
 * content; the agent view adds marks and notes, and hides nothing.
 * @param {string} next
 */
function setView(next) {
  view = next === "agent" ? "agent" : "person";
  document.documentElement.dataset.view = view;
  $("#view-switch", HTMLButtonElement).setAttribute("aria-checked", String(view === "agent"));
  const caption = $("#view-caption", HTMLElement);
  const key = view === "agent" ? "view_caption_agent" : "view_caption_person";
  caption.setAttribute("data-i18n", key);
  caption.textContent = t(key);
}

/** List what this site publishes for agents, as its manifest says: in the agent view, and on the landing page. */
function renderPublished() {
  fillPublished($("#published", HTMLElement), true);
  fillPublished($("#proof-published", HTMLElement), true);
  fillPublished($("#demo-published", HTMLElement), false);
}

/**
 * @param {HTMLElement} box
 * @param {boolean} links whether the files are links; the hero's copy is a picture of the page and links nowhere
 */
function fillPublished(box, links) {
  box.replaceChildren();
  if (published === null) return;
  if (published === false) {
    box.append(el("p", t("published_failed")));
    return;
  }
  /** @param {string} key @param {Node[]} items */
  const row = (key, items) => {
    const line = el("p");
    line.append(el("span", t(key), { class: "published-label" }));
    for (const item of items) line.append(" ", item);
    box.append(line);
  };
  row("published_actions", published.actions.map((name) => el("code", `website_${name}`)));
  row("published_files", published.files.map((file) => links ? el("a", file, { href: new URL(file, base).href }) : el("code", file)));
}

/**
 * A copy of a card for the landing page: the same card the help desk renders, without its id (so the
 * agent's show_service never finds it), without links (it is a picture of the page, kept out of the tab
 * order), and with its agent note under its own class (so the help desk's agent view does not count it).
 * @param {Result} r
 */
function landingCard(r) {
  const node = card(r);
  node.removeAttribute("id");
  node.removeAttribute("tabindex");
  node.className = "demo-card";
  for (const a of node.querySelectorAll("a")) a.replaceWith(el("span", a.textContent ?? "", { class: "demo-link" }));
  const title = node.querySelector("h3");
  if (title) title.replaceWith(el("p", title.textContent ?? "", { class: "demo-title" }));
  for (const n of node.querySelectorAll(".agent-note")) n.className = "demo-note";
  return node;
}

/**
 * The hero's walkthrough. It runs the help desk's own search over the published sample files on the
 * sample question, and shows the result as a person sees it and then as an agent can act on it.
 * "ask" types the question, "person" shows the cards, "agent" marks where an agent acts and ends the loop.
 */
const STAGES = /** @type {const} */ (["ask", "person", "agent"]);
/** @type {Record<string, number>} */
const STAGE_MS = { ask: 3400, person: 3600, agent: 6400 };
/** @type {typeof STAGES[number]} */
let demoStage = "agent";
let demoPaused = false;
let demoTimer = 0;
let typeTimer = 0;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Fill the walkthrough and the first proof from the loaded directory, in the page's language. */
function renderLanding() {
  const result = $("#demo-result", HTMLElement);
  const proof = $("#proof-card", HTMLElement);
  if (!lastDirectory) {
    result.replaceChildren(messageNode());
    proof.replaceChildren(messageNode());
    return;
  }
  const out = findServices(sites, { query: t("demo_question") }, { timeZone });
  const filters = out.interpreted.map(filterLabel).join(", ") || t("no_filters");
  const cards = el("div", "", { class: "demo-cards" });
  out.results.forEach((r, i) => {
    const node = landingCard(r);
    if (i === 0) node.classList.add("demo-shown");
    cards.append(node);
  });
  const scope = sampleScope(sites);
  const sampleNote = scope === "all" ? t("note_sample") : "";
  result.replaceChildren(
    el("p", t("summary", { who: t("demo_searched"), filters, count: out.results.length, total: out.total_services }), { class: "summary" }),
    cards,
    el("p", t("note") + sampleNote, { class: "note" }),
  );
  proof.replaceChildren(...(out.results[0] ? [landingCard(out.results[0])] : []));
  showTyped();
}

/** The question in the hero, whole, or typed so far in the "ask" stage. */
function showTyped() {
  const typed = $("#demo-typed", HTMLElement);
  clearInterval(typeTimer);
  const question = t("demo_question");
  if (demoStage !== "ask" || reducedMotion.matches) {
    typed.textContent = question;
    return;
  }
  // Go on from what is typed already, so a paused question resumes where it stopped.
  const current = typed.textContent ?? "";
  let shown = question.startsWith(current) ? current.length : 0;
  typed.textContent = question.slice(0, shown);
  if (demoPaused || shown >= question.length) return;
  typeTimer = window.setInterval(() => {
    shown += 1;
    typed.textContent = question.slice(0, shown);
    if (shown >= question.length) clearInterval(typeTimer);
  }, Math.floor((STAGE_MS.ask - 900) / question.length));
}

/** @param {typeof STAGES[number]} stage */
function setDemoStage(stage) {
  demoStage = stage;
  $("#demo", HTMLElement).dataset.stage = stage;
  if (stage === "ask") $("#demo-typed", HTMLElement).textContent = "";
  showTyped();
}

function scheduleDemo() {
  clearTimeout(demoTimer);
  if (demoPaused || reducedMotion.matches) return;
  demoTimer = window.setTimeout(() => {
    setDemoStage(STAGES[(STAGES.indexOf(demoStage) + 1) % STAGES.length]);
    scheduleDemo();
  }, STAGE_MS[demoStage]);
}

/** Start the walkthrough, or show its last frame, the agent's view, as a still when motion is reduced. */
function startDemo() {
  const toggle = $("#demo-toggle", HTMLButtonElement);
  clearTimeout(demoTimer);
  if (reducedMotion.matches) {
    toggle.hidden = true;
    setDemoStage("agent");
    return;
  }
  toggle.hidden = false;
  if (!demoPaused) setDemoStage("ask");
  scheduleDemo();
}

function setupDemo() {
  const toggle = $("#demo-toggle", HTMLButtonElement);
  toggle.addEventListener("click", () => {
    demoPaused = !demoPaused;
    const key = demoPaused ? "demo_play" : "demo_pause";
    toggle.setAttribute("data-i18n", key);
    toggle.textContent = t(key);
    $("#demo", HTMLElement).dataset.paused = String(demoPaused);
    showTyped();
    scheduleDemo();
  });
  reducedMotion.addEventListener("change", startDemo);
}

/**
 * Read what this site publishes for agents from its own agent-manifest.json and network file, so the
 * agent view shows what is published rather than a copy that could drift from it.
 */
async function loadPublished() {
  try {
    const manifestUrl = new URL("agent-manifest.json", base).href;
    const response = await fetch(manifestUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const manifest = await response.json();
    const networks = /** @type {Array<{ hocon?: unknown }>} */ (Array.isArray(manifest.networks) ? manifest.networks : []);
    const hocons = networks.map((n) => n.hocon).filter((h) => typeof h === "string");
    const tools = manifest.actions?.agentTools;
    published = {
      actions: Array.isArray(tools) ? tools.filter((name) => typeof name === "string") : [],
      files: ["agent-manifest.json", ...hocons.map((h) => new URL(h, manifestUrl).href.slice(base.length)), "directory.json"],
    };
    for (const hocon of hocons) {
      const network = await (await fetch(new URL(hocon, manifestUrl).href)).json();
      for (const link of Object.keys(network.link_labels ?? {})) {
        const at = link.lastIndexOf("/");
        partnerNetworks.set(link.slice(0, at + 1), link.slice(at + 1));
      }
    }
  } catch (error) {
    if (published === null) published = false;
    console.warn("The agent view could not read this site's manifest", error);
  }
  renderPublished();
  if (lastDirectory) renderOrgs(lastDirectory);
}

function setupForm() {
  for (const button of document.querySelectorAll(".lang-switch button")) {
    button.addEventListener("click", () => setLanguage(button.getAttribute("data-lang") ?? "en"));
  }
  $("#view-switch", HTMLButtonElement).addEventListener("click", () => setView(view === "agent" ? "person" : "agent"));
  setLanguage(lang);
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
  lastDirectory = directory;
  $("#desk-name", HTMLElement).textContent = directory.info.name;
  $("#demo-desk", HTMLElement).textContent = directory.info.name;
  $("#sample-notice", HTMLElement).hidden = !directory.info.sample;
  renderOrgs(directory);
  resultsMessage = { key: "loaded", vars: { count: sites.length } };
  if (!lastSearch) $("#results", HTMLElement).replaceChildren(messageNode());
  renderLanding();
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
    assistantKey = needsKey ? "assistant_needs_key" : engine.mockLLM ? "assistant_mock" : "assistant_real";
    status.textContent = t(assistantKey);
  } catch (error) {
    assistantKey = "assistant_failed";
    status.textContent = t(assistantKey);
    console.error("Assistant startup failed", error);
  }
}

/** @type {any} */ (globalThis).openDoor = {
  find: (/** @type {object} */ args) => find(args, "agent"),
  show,
};
setupForm();
setupDemo();
/** Resolves to "" once the directory is loaded, or to the message saying why it could not be. */
const ready = loadAll().then(() => "", (error) => {
  const reason = error instanceof Error ? error.message : String(error);
  const message = `The directory could not be loaded: ${reason}.`;
  resultsMessage = { key: "directory_failed", vars: { reason } };
  $("#results", HTMLElement).replaceChildren(messageNode());
  renderLanding();
  announce(t(resultsMessage.key, resultsMessage.vars));
  console.warn(message);
  return message;
});
void ready.then(startDemo);
void loadPublished();
await bootAssistant();
