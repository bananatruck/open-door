// The kit page: reads the form, shows every problem next to its field, previews the generated files,
// and downloads the site as one ZIP with the runtime copied in unmodified.
import { downloadEntries, factsFromForm, formHours, kitFiles } from "../src/kit.js";
import { nextDay } from "../src/hours.js";
import { validateFacts } from "../src/schema.js";
import { orgNetwork } from "../src/generate.js";
import { makeZip } from "../src/zip.js";
import { CATEGORIES, COSTS, DAYS, LANGUAGES } from "../src/vocab.js";
import { LANGS, STRINGS, loadLang, problemText, saveLang, translate } from "../i18n.js";

/**
 * @typedef {import("../src/kit.js").KitForm} KitForm
 * @typedef {import("../src/kit.js").ServiceForm} ServiceForm
 * @typedef {{ rules: import("../src/generate.js").TemplateRules, bridgePage: string, runtimeFiles: string[] }} Template
 */

/** The upstream builder warns when an agent's expanded instructions pass this many characters. */
const INSTRUCTION_BUDGET = 5000;

/**
 * @template {Element} T
 * @param {string} selector
 * @param {new () => T} type
 * @param {ParentNode} [root]
 * @returns {T}
 */
function $(selector, type, root = document) {
  const node = root.querySelector(selector);
  if (!(node instanceof type)) throw new Error(`Missing ${selector}`);
  return node;
}

/**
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

const STRINGS_EN = STRINGS.en;

/** The page's language, shared with the help desk for the visit. */
let lang = loadLang();
/** @param {string} key @param {Record<string, string | number>} [vars] */
const t = (key, vars) => translate(lang, key, vars);
/** @param {string} text */
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A slot value that is itself a key of the string table: "@day_sat" gives the day as the table writes
 * it, "^day_sat" capitalized. Other values are shown as they are.
 * @param {Record<string, string | number>} vars
 */
function resolve(vars) {
  /** @type {Record<string, string | number>} */
  const out = {};
  for (const [name, v] of Object.entries(vars)) {
    out[name] = typeof v === "string" && /^[@^]/.test(v) ? (v[0] === "^" ? cap(t(v.slice(1))) : t(v.slice(1))) : v;
  }
  return out;
}

/**
 * Give a node its text from the string table and remember the key, so a change of language can show it again.
 * @template {Element} N
 * @param {N} node
 * @param {string} key
 * @param {Record<string, string | number>} [vars]
 * @param {boolean} [capital] capitalize the first letter (Spanish writes language names in lower case)
 * @returns {N}
 */
function tx(node, key, vars = {}, capital = false) {
  node.setAttribute("data-i18n", key);
  if (Object.keys(vars).length) node.setAttribute("data-i18n-vars", JSON.stringify(vars));
  else node.removeAttribute("data-i18n-vars");
  if (capital) node.setAttribute("data-i18n-cap", "");
  const text = t(key, resolve(vars));
  node.textContent = capital ? cap(text) : text;
  return node;
}

/** The same for an aria-label. @template {Element} N @param {N} node @param {string} key @param {Record<string, string | number>} [vars] @returns {N} */
function txLabel(node, key, vars = {}) {
  node.setAttribute("data-i18n-label", key);
  node.setAttribute("data-i18n-label-vars", JSON.stringify(vars));
  node.setAttribute("aria-label", t(key, resolve(vars)));
  return node;
}

/** Show every remembered text again in the page's language. */
function applyText() {
  for (const node of document.querySelectorAll("[data-i18n]")) {
    const text = t(node.getAttribute("data-i18n") ?? "", resolve(JSON.parse(node.getAttribute("data-i18n-vars") ?? "{}")));
    node.textContent = node.hasAttribute("data-i18n-cap") ? cap(text) : text;
  }
  for (const node of document.querySelectorAll("[data-i18n-label]")) {
    node.setAttribute("aria-label", t(node.getAttribute("data-i18n-label") ?? "", resolve(JSON.parse(node.getAttribute("data-i18n-label-vars") ?? "{}"))));
  }
}

/** @param {string} key @param {HTMLElement} control */
function labelled(key, control) {
  const wrap = el("label");
  wrap.append(tx(el("span"), key), control);
  return wrap;
}

/** @param {string} id @param {string[]} values @param {string} prefix key prefix of each option's text */
function select(id, values, prefix) {
  const node = /** @type {HTMLSelectElement} */ (el("select", "", { id }));
  node.append(tx(new Option("", ""), "kit_choose"));
  for (const value of values) node.append(tx(new Option("", value), `${prefix}${value}`));
  return node;
}

let serviceCount = 0;

/** Add one service fieldset to the form. @param {Partial<ServiceForm>} [values] */
function addService(values = {}) {
  const i = serviceCount++;
  const p = `s${i}`;
  const box = el("fieldset", "", { class: "group service-form", id: `${p}-box`, "data-index": String(i) });
  box.append(tx(el("legend"), "kit_service", { n: i + 1 }));
  box.append(labelled("kit_name", el("input", "", { id: `${p}-name`, maxlength: "80" })));
  box.append(labelled("kit_category", select(`${p}-category`, Object.keys(CATEGORIES), "cat_")));
  box.append(labelled("kit_description", el("textarea", "", { id: `${p}-description`, rows: "2", maxlength: "400" })));

  const hours = el("fieldset", "", { class: "hours-grid", id: `${p}-hours` });
  hours.append(tx(el("legend"), "kit_hours_legend"));
  const two = el("label", "", { class: "check" });
  const twoBox = /** @type {HTMLInputElement} */ (el("input", "", { type: "checkbox", id: `${p}-two` }));
  two.append(twoBox, " ", tx(el("span"), "kit_two"));
  hours.append(two);
  for (const day of DAYS) {
    for (const suffix of ["", "2"]) {
      const again = suffix ? "_again" : "";
      const row = el("div", "", { class: suffix ? "hours-row second" : "hours-row" });
      if (suffix) row.hidden = true;
      const label = el("span", "", { class: "day", id: `${p}-${day}-label${suffix}` });
      row.append(suffix ? tx(label, "kit_and") : tx(label, `day_${day}`, {}, true));
      row.append(txLabel(el("input", "", { type: "time", id: `${p}-${day}-open${suffix}` }), `kit_opens${again}`, { day: `^day_${day}` }));
      row.append(tx(el("span", "", { "aria-hidden": "true" }), "kit_to"));
      row.append(txLabel(el("input", "", { type: "time", id: `${p}-${day}-close${suffix}`, "aria-describedby": `${p}-${day}-night${suffix}` }), `kit_closes${again}`, { day: `^day_${day}` }));
      row.append(el("span", "", { class: "night", id: `${p}-${day}-night${suffix}` }));
      hours.append(row);
    }
  }
  twoBox.addEventListener("change", () => {
    for (const row of hours.querySelectorAll(".hours-row.second")) /** @type {HTMLElement} */ (row).hidden = !twoBox.checked;
  });
  box.append(hours);

  const langs = el("fieldset", "", { class: "checks", id: `${p}-languages` });
  langs.append(tx(el("legend"), "kit_languages"));
  for (const code of Object.keys(LANGUAGES)) {
    const item = el("label", "", { class: "check" });
    item.append(el("input", "", { type: "checkbox", value: code, id: `${p}-lang-${code}` }), " ", tx(el("span"), `lang_${code}`, {}, true));
    langs.append(item);
  }
  box.append(langs);

  const idq = el("fieldset", "", { class: "checks", id: `${p}-idreq` });
  idq.append(tx(el("legend"), "kit_id_question"));
  for (const [value, key] of [["no", "kit_no"], ["yes", "kit_yes"]]) {
    const item = el("label", "", { class: "check" });
    item.append(el("input", "", { type: "radio", name: `${p}-idreq`, value, id: `${p}-idreq-${value}` }), " ", tx(el("span"), key));
    idq.append(item);
  }
  box.append(idq);
  box.append(labelled("kit_cost", select(`${p}-cost`, Object.keys(COSTS), "cost_")));
  box.append(labelled("kit_eligibility", el("textarea", "", { id: `${p}-eligibility`, rows: "2", maxlength: "300" })));
  box.append(labelled("kit_notes", el("textarea", "", { id: `${p}-notes`, rows: "2", maxlength: "300" })));
  const remove = tx(el("button", "", { type: "button", class: "secondary" }), "kit_remove", { n: i + 1 });
  remove.addEventListener("click", () => {
    box.remove();
    renumber();
    update();
    $("#add-service", HTMLButtonElement).focus();
  });
  box.append(remove);
  $("#services", HTMLElement).append(box);
  renumber();
  setService(p, values);
}

/** Number the services by their place in the form, as the problem list does, after one is removed. */
function renumber() {
  document.querySelectorAll(".service-form").forEach((box, n) => {
    const legend = box.querySelector(":scope > legend");
    const remove = box.querySelector(":scope > button.secondary");
    if (legend) tx(legend, "kit_service", { n: n + 1 });
    if (remove) tx(remove, "kit_remove", { n: n + 1 });
  });
}

/** @param {string} p @param {Partial<ServiceForm>} v */
function setService(p, v) {
  const set = (/** @type {string} */ id, /** @type {string | undefined} */ value) => {
    if (value !== undefined) /** @type {HTMLInputElement} */ (document.getElementById(id)).value = value;
  };
  set(`${p}-name`, v.name);
  set(`${p}-category`, v.category);
  set(`${p}-description`, v.description);
  set(`${p}-cost`, v.cost);
  set(`${p}-eligibility`, v.eligibility);
  set(`${p}-notes`, v.notes);
  for (const [day, entered] of Object.entries(v.days ?? {})) {
    for (const [slot, h] of (Array.isArray(entered) ? entered : [entered]).slice(0, 2).entries()) {
      set(`${p}-${day}-open${slot ? "2" : ""}`, h.open);
      set(`${p}-${day}-close${slot ? "2" : ""}`, h.close);
    }
  }
  for (const code of v.languages ?? []) /** @type {HTMLInputElement} */ (document.getElementById(`${p}-lang-${code}`)).checked = true;
  if (v.id_required) /** @type {HTMLInputElement} */ (document.getElementById(`${p}-idreq-${v.id_required}`)).checked = true;
}

/** @param {string} id */
const value = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id)).value;

/** @returns {KitForm} */
function readForm() {
  /** @type {ServiceForm[]} */
  const services = [];
  for (const box of document.querySelectorAll(".service-form")) {
    const p = `s${box.getAttribute("data-index")}`;
    /** @type {Record<string, Array<{ open: string, close: string }>>} */
    const days = {};
    // The second openings count only while their boxes are shown.
    const two = $(`#${p}-two`, HTMLInputElement, box).checked;
    for (const day of DAYS) {
      days[day] = [{ open: value(`${p}-${day}-open`), close: value(`${p}-${day}-close`) }];
      if (two) days[day].push({ open: value(`${p}-${day}-open2`), close: value(`${p}-${day}-close2`) });
    }
    const checked = /** @type {HTMLInputElement | null} */ (box.querySelector(`input[name="${p}-idreq"]:checked`));
    services.push({
      name: value(`${p}-name`),
      category: value(`${p}-category`),
      description: value(`${p}-description`),
      days,
      languages: [...box.querySelectorAll(`#${p}-languages input:checked`)].map((n) => /** @type {HTMLInputElement} */ (n).value),
      id_required: checked ? checked.value : "",
      cost: value(`${p}-cost`),
      eligibility: value(`${p}-eligibility`),
      notes: value(`${p}-notes`),
    });
  }
  return {
    name: value("org-name"),
    id: value("org-id"),
    address: value("org-address"),
    phone: value("org-phone"),
    website: value("org-website"),
    sample: $("#org-sample", HTMLInputElement).checked,
    updated: value("org-updated"),
    timezone: value("org-timezone"),
    services,
  };
}

/**
 * The form field a validation path points at, and a readable name for it in the page's language.
 * @param {string} path
 * @param {any} doc
 * @returns {{ id: string, label: string }}
 */
function fieldFor(path, doc) {
  const org = /^\$\.org\.(\w+)/.exec(path);
  if (org) return { id: `org-${org[1] === "sample" ? "sample" : org[1]}`, label: `kit_f_org_${org[1]}` in STRINGS_EN ? t(`kit_f_org_${org[1]}`) : t("kit_f_org_field", { field: org[1] }) };
  if (path === "$.updated") return { id: "org-updated", label: t("kit_f_updated") };
  if (path === "$.timezone") return { id: "org-timezone", label: t("kit_f_timezone") };
  const svc = /^\$\.services\[(\d+)\](?:\.(\w+))?(?:\[(\d+)\])?(?:\.(\w+))?/.exec(path);
  if (svc) {
    const n = Number(svc[1]);
    const box = document.querySelectorAll(".service-form")[n];
    const p = `s${box?.getAttribute("data-index")}`;
    const field = svc[2] ?? "name";
    const service = t("kit_service", { n: n + 1 });
    if (field === "hours" && svc[3] !== undefined) {
      // The published openings come from the day boxes through formHours, in the same order, so the
      // morning half of a night points back at the box of the day the night started on.
      const form = readForm().services[n];
      const opening = form ? formHours(form.days)[Number(svc[3])] : undefined;
      const day = opening?.field.day ?? doc.services?.[n]?.hours?.[Number(svc[3])]?.day;
      const morning = opening !== undefined && opening.field.day !== opening.day;
      const end = morning || svc[4] === "close" ? "close" : "open";
      const second = opening?.field.slot === 1;
      const id = `${p}-${day}-${end}${second ? "2" : ""}`;
      if (!DAYS.includes(day)) return { id, label: t("kit_f_hours", { service }) };
      const key = `kit_f_day${second ? "2" : ""}${svc[4] || morning ? `_${end}` : ""}`;
      return { id, label: t(key, { service, day: cap(t(`day_${day}`)) }) };
    }
    if (field === "hours") return { id: `${p}-mon-open`, label: t("kit_f_hours", { service }) };
    if (field === "languages") return { id: `${p}-lang-en`, label: t("kit_f_languages", { service }) };
    if (field === "id_required") return { id: `${p}-idreq-no`, label: t("kit_f_id_required", { service }) };
    if (field === "id") return { id: `${p}-name`, label: t("kit_f_name", { service }) };
    const key = `kit_f_${field}`;
    return { id: `${p}-${field}`, label: key in STRINGS_EN ? t(key, { service }) : t("kit_f_field", { service, field: field.replace("_", " ") }) };
  }
  return { id: "add-service", label: t("kit_f_services") };
}

/**
 * The key of plainer words for the problems a volunteer meets most, or "" to show the validator's own message.
 * @param {import("../src/schema.js").Problem} problem
 */
function friendly(problem) {
  if (problem.path.endsWith(".category")) return "kit_p_category";
  if (problem.path.endsWith(".cost")) return "kit_p_cost";
  if (problem.path.endsWith(".id_required")) return "kit_p_id_required";
  if (problem.path.endsWith(".languages")) return "kit_p_languages";
  if (/\.services\[\d+\]\.hours$/.test(problem.path) && problem.message.startsWith("must list")) return "kit_p_hours";
  if (problem.message === "overlaps another opening on the same day.") return "kit_p_overlap";
  if (problem.path === "$.org.id" && !value("org-name").trim() && !value("org-id").trim()) return "kit_p_id_from_name";
  if (problem.path === "$.org.id" && !value("org-id").trim()) return "kit_p_id_no_letters";
  return "";
}

/** @type {Template | null} */
let template = null;
/** Why the templates could not be loaded, or "" while loading or once loaded. */
let templateError = "";
/** @type {Record<string, string> | null} */
let current = null;
/** @type {string} */
let currentId = "";
/** The pending update after typing, which a download runs at once instead. */
let updateTimer = 0;

/** Say next to each day that closes earlier than it opens that it closes the next morning. @param {KitForm} form */
function showNights(form) {
  document.querySelectorAll(".service-form").forEach((box, n) => {
    const p = `s${box.getAttribute("data-index")}`;
    for (const day of DAYS) {
      const entered = form.services[n]?.days[day];
      const list = Array.isArray(entered) ? entered : entered ? [entered] : [];
      for (const suffix of ["", "2"]) {
        const h = list[suffix ? 1 : 0];
        const night = h && h.open && h.close && h.close !== "00:00" && h.close < h.open;
        const note = document.getElementById(`${p}-${day}-night${suffix}`);
        if (note && night) tx(note, "kit_night", { day: `@day_${nextDay(day)}` });
        else if (note) {
          note.removeAttribute("data-i18n");
          note.textContent = "";
        }
      }
    }
  });
}

function update() {
  const form = readForm();
  showNights(form);
  const doc = factsFromForm(form);
  const result = validateFacts(doc);
  const check = $("#check", HTMLElement);
  const list = $("#problems", HTMLUListElement);
  const download = $("#download", HTMLButtonElement);
  list.replaceChildren();
  for (const node of document.querySelectorAll("[aria-invalid]")) node.removeAttribute("aria-invalid");
  if (!result.ok) {
    tx(check, result.problems.length === 1 ? "kit_to_fix_one" : "kit_to_fix_other", { count: result.problems.length });
    for (const problem of result.problems) {
      const field = fieldFor(problem.path, doc);
      document.getElementById(field.id)?.setAttribute("aria-invalid", "true");
      const plain = friendly(problem);
      const text = plain ? t("kit_problem", { field: field.label, text: t(plain) }) : t("kit_problem_raw", { field: field.label, text: problemText(lang, problem.message) });
      const link = el("a", text, { href: `#${field.id}` });
      link.addEventListener("click", (event) => {
        event.preventDefault();
        document.getElementById(field.id)?.focus();
      });
      const item = el("li");
      item.append(link);
      list.append(item);
    }
    download.disabled = true;
    current = null;
    renderFiles(null);
    return;
  }
  if (!template) {
    if (templateError) tx(check, "kit_templates_failed", { reason: templateError });
    else tx(check, "kit_loading_templates");
    return;
  }
  current = kitFiles(result.facts, template);
  currentId = result.facts.org.id;
  tx(check, "kit_ready", { count: Object.keys(current).length });
  download.disabled = false;
  const network = orgNetwork(result.facts, template.rules);
  const strings = /** @type {Record<string, string>} */ (network.commondefs.replacement_strings);
  const expanded = network.tools[0].instructions.replace(/\{(\w+)\}/g, (m, k) => strings[k] ?? m).length;
  const budget = $("#budget", HTMLElement);
  budget.hidden = expanded <= INSTRUCTION_BUDGET;
  tx(budget, "kit_budget", { length: expanded, budget: INSTRUCTION_BUDGET });
  renderFiles(current);
}

/** @param {Record<string, string> | null} files */
function renderFiles(files) {
  const list = $("#files", HTMLUListElement);
  const previews = $("#previews", HTMLElement);
  list.replaceChildren();
  previews.replaceChildren();
  if (!files) {
    list.append(tx(el("li"), "kit_fix_first"));
    return;
  }
  for (const [name, text] of Object.entries(files)) list.append(tx(el("li"), "kit_file", { name, bytes: new TextEncoder().encode(text).length }));
  list.append(tx(el("li"), "kit_runtime_files", { count: template?.runtimeFiles.length ?? 0 }));
  for (const name of ["services.json", "agent-manifest.json", Object.keys(files).find((n) => n.endsWith(".network.json")) ?? ""]) {
    if (!name) continue;
    const details = el("details");
    details.append(tx(el("summary"), "kit_show", { name }), el("pre", files[name], { tabindex: "0" }));
    previews.append(details);
  }
}

async function downloadZip() {
  // Check the form as it is now: an edit made within the update delay has not been checked yet.
  clearTimeout(updateTimer);
  update();
  if (!current || !template) return;
  // The organization and its files at the click; an edit while the runtime arrives does not change them.
  const id = currentId;
  const files = current;
  const status = $("#download-status", HTMLElement);
  tx(status, "kit_collecting");
  const out = await downloadEntries(id, files, template.runtimeFiles, (file) => fetch(new URL(`../runtime/${file}`, import.meta.url)));
  if (!out.ok) {
    if (out.status === null) tx(status, "kit_runtime_unreachable", { file: out.file });
    else tx(status, "kit_runtime_failed", { file: out.file, status: out.status });
    return;
  }
  const zip = makeZip(out.entries);
  const url = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (zip)], { type: "application/zip" }));
  const a = el("a", "", { href: url, download: `${id}-site.zip` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  tx(status, "kit_downloaded", { zip: `${id}-site.zip`, count: out.entries.length, kb: Math.round(zip.length / 1024) });
}

const EXAMPLE = {
  org: { name: "Maple Avenue Community Fridge", address: "55 Maple Avenue, Alder Creek (fictional sample)", phone: "555-0163" },
  services: [
    {
      name: "Community fridge", category: "food", description: "A public fridge stocked by neighbors and local shops. Take what you need.",
      days: { mon: { open: "08:00", close: "20:00" }, wed: { open: "08:00", close: "20:00" }, fri: { open: "08:00", close: "20:00" } },
      languages: ["en", "es", "vi"], id_required: "no", cost: "free", eligibility: "Everyone.", notes: "Please do not leave opened food.",
    },
  ],
};

function fillExample() {
  $("#org-name", HTMLInputElement).value = EXAMPLE.org.name;
  $("#org-id", HTMLInputElement).value = "";
  $("#org-address", HTMLInputElement).value = EXAMPLE.org.address;
  $("#org-phone", HTMLInputElement).value = EXAMPLE.org.phone;
  $("#org-website", HTMLInputElement).value = "";
  $("#org-sample", HTMLInputElement).checked = true;
  $("#services", HTMLElement).replaceChildren();
  serviceCount = 0;
  for (const s of EXAMPLE.services) addService(s);
  update();
}

/** Show the page in the chosen language, keeping everything typed in the form. @param {string} next */
function setLanguage(next) {
  lang = LANGS.includes(next) ? next : "en";
  saveLang(lang);
  document.documentElement.lang = lang;
  document.title = t("kit_title");
  applyText();
  for (const button of document.querySelectorAll(".lang-switch button")) button.setAttribute("aria-pressed", String(button.getAttribute("data-lang") === lang));
  update();
}

function setup() {
  for (const button of document.querySelectorAll(".lang-switch button")) {
    button.addEventListener("click", () => setLanguage(button.getAttribute("data-lang") ?? "en"));
  }
  const listed = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York"];
  // Browsers list only region zones; the schema also accepts UTC.
  const zones = listed.includes("UTC") ? listed : [...listed, "UTC"];
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tz = $("#org-timezone", HTMLSelectElement);
  for (const zone of zones) tz.append(new Option(zone.replaceAll("_", " "), zone));
  tz.value = zones.includes(local) ? local : zones[0];
  const today = new Date();
  $("#org-updated", HTMLInputElement).value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  addService();
  $("#kit-form", HTMLFormElement).addEventListener("input", () => {
    clearTimeout(updateTimer);
    updateTimer = window.setTimeout(update, 120);
  });
  $("#kit-form", HTMLFormElement).addEventListener("submit", (event) => event.preventDefault());
  $("#add-service", HTMLButtonElement).addEventListener("click", () => {
    addService();
    update();
    $(`#s${serviceCount - 1}-name`, HTMLInputElement).focus();
  });
  $("#example", HTMLButtonElement).addEventListener("click", fillExample);
  $("#download", HTMLButtonElement).addEventListener("click", () => void downloadZip());
  setLanguage(lang);
}

setup();
try {
  const response = await fetch(new URL("./template.json", import.meta.url));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  template = await response.json();
} catch (error) {
  templateError = error instanceof Error ? error.message : String(error);
}
update();
