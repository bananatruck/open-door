#!/usr/bin/env node
// Browser check of a production build, in Chromium, at 1440x900 and 390x844.
//
// It builds into .cache/e2e-dist with the help desk on one origin and the organizations on another,
// serves both, and then checks, failing on the first problem:
// - the upstream partner checker accepts every organization network from the help desk's origin;
// - the help desk boots the runtime from its manifest, the no-model form finds the right services,
//   and the scripted mock runs the whole chat flow: three partner networks on the other origin, the
//   find_services action and its cards, and show_service's highlight;
// - an overnight shelter (two openings either side of midnight) is open now at 02:00 and shows as one night;
// - the help desk in Spanish: the switch sets the page's language, the form, cards, summary and
//   not-used reasons are in Spanish, nothing of the page's own text is left in English, axe passes,
//   and the choice is kept on reload;
// - the kit takes a night as a closing time before the opening time, and a second opening on a day;
// - the kit in Spanish: the help desk's choice carries to it, its labels, problems (validator messages
//   included), night note and file list are in Spanish, axe passes, and English comes back with every
//   entry kept;
// - axe finds no WCAG 2 A or AA violation on this project's own markup, focus is visible, and every
//   form control has a name;
// - the view switch marks where an agent can act (form, cards, chat, organization networks), lists the
//   actions and files from the site's manifest, passes axe, and is in Spanish when the page is;
// - an organization page works on its own;
// - the kit's example downloads a ZIP that unzips into a site which the upstream builder and partner
//   checker accept, and whose own assistant answers in the browser;
// - the kit's download has an edit made just before the click, downloads nothing when that edit makes the
//   form invalid, stays one organization's site when the organization is renamed while the runtime
//   arrives, and reports a runtime file whose transfer fails, downloading on the next click;
// - the landing page above the help desk: its headline and sample label, the hero walkthrough running the
//   help desk's own search to the agent's view, its pause button, the link down to the help desk, a still under
//   reduced motion, and axe in the dark theme;
// - no page logs a console error or has a failed request.
//
// CHROMIUM overrides the browser path. --screenshots saves docs/screenshots/*.png.
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { ROOT, RUNTIME_DIR } from "./runtime-files.mjs";
import { serve } from "./serve.mjs";

const HUB_PORT = 4183;
const ORGS_PORT = 4184;
const KIT_PORT = 4185;
const SAME_PORT = 4186;
const HUB = `http://127.0.0.1:${HUB_PORT}/open-door/`;
const ORGS = `http://127.0.0.1:${ORGS_PORT}/`;
const OUT = join(ROOT, ".cache", "e2e-dist");
const SHOTS = process.argv.includes("--screenshots") ? join(ROOT, "docs", "screenshots") : null;
const QUESTION = "Where can I get groceries on Saturday without ID? I speak Spanish.";
// Without CHROMIUM or the local copy, Playwright uses the browser `playwright-core install chromium` put in its cache.
const CHROMIUM = process.env.CHROMIUM
  ?? ["/opt/pw-browsers/chromium-1243/chrome-linux64/chrome"].find((p) => existsSync(p));
const AXE = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

let checks = 0;
/** @param {unknown} ok @param {string} what */
function check(ok, what) {
  if (!ok) throw new Error(`FAILED: ${what}`);
  checks++;
  console.log(`ok ${checks} - ${what}`);
}

const run = promisify(execFile);

/**
 * Run a Node script without blocking this process, whose own servers must keep answering it.
 * @param {string} script
 * @param {string[]} args
 */
async function node(script, args) {
  try {
    return (await run(process.execPath, [script, ...args], { encoding: "utf8", timeout: 60000 })).stdout;
  } catch (error) {
    const e = /** @type {{ stdout?: string, stderr?: string }} */ (error);
    return `${e.stdout ?? ""}${e.stderr ?? ""}`;
  }
}

/** @param {import("playwright-core").Page} page */
function watch(page) {
  /** @type {string[]} */
  const problems = [];
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console error: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("requestfailed", (r) => problems.push(`request failed: ${r.url()} ${r.failure()?.errorText ?? ""}`));
  page.on("response", (r) => { if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`); });
  return problems;
}

/**
 * axe on the whole page, including the runtime's chat UI, which this project themes through the
 * runtime's CSS variables but does not modify.
 * @param {import("playwright-core").Page} page
 * @param {string} where
 */
async function axe(page, where) {
  await page.addScriptTag({ content: AXE });
  const found = await page.evaluate(async () => {
    // @ts-ignore axe is injected above
    const r = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] });
    return r.violations.map((/** @type {any} */ v) => `${v.id}: ${v.nodes.length} node(s), e.g. ${v.nodes[0]?.target}`);
  });
  check(found.length === 0, `${where}: axe finds no WCAG 2 A/AA violation${found.length ? `\n  ${found.join("\n  ")}` : ""}`);
}

/** @param {import("playwright-core").Page} page @param {string} scope */
async function unnamedControls(page, scope) {
  return page.evaluate((sel) => [...document.querySelectorAll(`${sel} input, ${sel} select, ${sel} textarea, ${sel} button`)]
    .filter((n) => !(/** @type {HTMLInputElement} */ (n).labels?.length) && !n.getAttribute("aria-label") && !n.textContent?.trim())
    .map((n) => n.id || n.outerHTML.slice(0, 60)), scope);
}

/** @param {import("playwright-core").Page} page */
async function approveConsents(page, max = 40) {
  let approved = 0;
  for (let i = 0; i < max; i++) {
    const allow = page.getByRole("button", { name: "Allow", exact: true });
    if (await allow.count()) {
      await allow.last().click();
      approved++;
      continue;
    }
    if ((await page.locator(".ns-inputbar").getAttribute("data-turn-active")) === "false" && i > 1) break;
    await page.waitForTimeout(400);
  }
  return approved;
}

/** @param {import("playwright-core").Page} page @param {string} text */
async function ask(page, text) {
  await page.fill("#ns-input", text);
  await page.click("#ns-send");
  await page.waitForTimeout(300);
  const approved = await approveConsents(page);
  await page.waitForFunction(() => document.querySelector(".ns-inputbar")?.getAttribute("data-turn-active") === "false", null, { timeout: 30000 });
  return approved;
}

async function main() {
  await rm(OUT, { recursive: true, force: true });
  execFileSync(process.execPath, [join(ROOT, "scripts/build.mjs")], { env: { ...process.env, OUT_DIR: OUT, SITE_URL: HUB, ORGS_URL: ORGS }, stdio: "ignore" });
  const servers = [await serve(OUT, "/open-door/", HUB_PORT), await serve(join(OUT, "orgs"), "/", ORGS_PORT)];
  const scratch = await mkdtemp(join(tmpdir(), "open-door-e2e-"));
  const browser = await chromium.launch({ executablePath: CHROMIUM });
  try {
    for (const id of ["linden-street-pantry", "eastgate-free-clinic", "riverside-commons"]) {
      const out = await node(join(ROOT, "upstream/agentify-website/scripts/check_partner.mjs"), [`${ORGS}${id}/${id.replace(/-/g, "_")}`, "--origin", new URL(HUB).origin]);
      check(/^OK: /m.test(out), `upstream partner check accepts ${id} from the help desk's origin`);
    }
    if (SHOTS) await mkdir(SHOTS, { recursive: true });

    for (const [label, viewport] of /** @type {const} */ ([["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]])) {
      const context = await browser.newContext({ viewport, acceptDownloads: true });
      const page = await context.newPage();
      const problems = watch(page);
      await page.goto(HUB);
      await page.waitForSelector("#ns-input");
      await page.waitForFunction(() => document.querySelectorAll("#orgs li").length === 3);
      check(true, `${label}: the help desk boots the runtime and lists 3 organizations`);
      check(/scripted demo model/.test(await page.locator("#assistant-status").innerText()), `${label}: the status line says the scripted mock is in use`);
      check(await page.locator(".ns-llmbadge.mock").count() === 1, `${label}: the runtime shows its own mock badge`);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      check(width <= viewport.width, `${label}: no horizontal scrolling (${width}px wide)`);

      // The landing page above the help desk, on the same route: its hero runs the help desk's own search
      // on the sample question, as a person sees it and then as an agent can act on it, and can be paused.
      const hero = await page.evaluate(() => ({
        title: document.querySelector("h1")?.textContent,
        pill: document.querySelector(".status-pill")?.textContent,
        sample: document.querySelector("#demo .window-sample")?.textContent,
        cta: document.querySelector("#hero-cta")?.getAttribute("href"),
      }));
      check(hero.title === "Find free food and care, with hours straight from the source" && hero.pill === "Runs in your browser, no account"
        && hero.sample === "Sample directory: fictional organizations" && hero.cta === "#desk",
        `${label}: the landing page opens on its headline, a true status line and the sample label on the product (${JSON.stringify(hero)})`);
      const stages = [];
      for (const stage of ["ask", "person", "agent"]) {
        await page.waitForFunction((s) => document.querySelector("#demo")?.getAttribute("data-stage") === s, stage, { timeout: 15000 });
        stages.push(stage);
      }
      const walk = await page.evaluate(() => ({
        cards: [...document.querySelectorAll("#demo .demo-card .demo-title")].map((n) => n.textContent),
        notes: [...document.querySelectorAll("#demo .demo-note")].filter((n) => /** @type {HTMLElement} */ (n).offsetParent !== null).length,
        published: document.querySelector("#demo-published")?.textContent ?? "",
        question: document.querySelector("#demo-typed")?.textContent,
        ids: document.querySelectorAll("#demo [id^=card-], #proof-card [id^=card-]").length,
        links: document.querySelectorAll("#demo a, #proof-card a").length,
      }));
      if (SHOTS && label === "desktop") await page.screenshot({ path: join(SHOTS, "0-landing.png") });
      check(JSON.stringify(stages) === JSON.stringify(["ask", "person", "agent"]) && JSON.stringify(walk.cards) === JSON.stringify(["Grocery pantry", "Saturday produce table"])
        && walk.notes === 3 && /website_find_services website_show_service/.test(walk.published) && walk.question === QUESTION && walk.ids === 0 && walk.links === 0,
        `${label}: the hero runs the help desk's search on the sample question with the published files and ends on the agent's view (${JSON.stringify(walk)})`);
      await page.click("#demo-toggle");
      const pausedAt = await page.locator("#demo").getAttribute("data-stage");
      // Longer than the longest stage (6400 ms in site/app.js), so a walkthrough whose timer kept running while paused would have moved on.
      await page.waitForTimeout(7000);
      const heldAt = await page.locator("#demo").getAttribute("data-stage");
      const offersPlay = await page.locator("#demo-toggle").innerText() === "Play the walkthrough";
      await page.click("#demo-toggle");
      const resumed = await page.waitForFunction((s) => document.querySelector("#demo")?.getAttribute("data-stage") !== s, pausedAt, { timeout: 15000 }).then(() => true, () => false);
      check(pausedAt === heldAt && offersPlay && resumed,
        `${label}: "Pause the walkthrough" holds the hero on its stage for longer than a stage lasts, the button then offers to play it, and playing moves it on (${pausedAt}, ${heldAt}, ${resumed})`);
      await page.click("#hero-cta");
      await page.waitForFunction(() => location.hash === "#desk");
      const deskTop = await page.evaluate(() => /** @type {Element} */ (document.querySelector("#desk")).getBoundingClientRect().top);
      check(deskTop >= 0 && deskTop < viewport.height / 2, `${label}: the hero's button takes the visitor to the help desk on the same page (${deskTop}px from the top)`);
      if (SHOTS && label === "desktop") await page.screenshot({ path: join(SHOTS, "1-help-desk.png") });

      // With reduced motion the hero is a still of its last frame, the agent's view, and nothing offers to pause.
      const stillPage = await context.newPage();
      await stillPage.emulateMedia({ reducedMotion: "reduce" });
      await stillPage.goto(HUB);
      await stillPage.waitForFunction(() => document.querySelectorAll("#demo .demo-card").length === 2);
      await stillPage.waitForTimeout(4000);
      const stillState = await stillPage.evaluate(() => ({
        stage: document.querySelector("#demo")?.getAttribute("data-stage"),
        toggle: /** @type {HTMLElement} */ (document.querySelector("#demo-toggle")).offsetParent !== null,
        question: document.querySelector("#demo-typed")?.textContent,
      }));
      check(stillState.stage === "agent" && !stillState.toggle && stillState.question === QUESTION,
        `${label}: with reduced motion the hero is a still of the agent's view, with no pause button (${JSON.stringify(stillState)})`);
      await stillPage.close();

      // The dark theme, from the system setting: the landing page and the help desk pass axe in it too.
      const dark = await browser.newContext({ viewport, colorScheme: "dark" });
      const darkPage = await dark.newPage();
      await darkPage.goto(HUB);
      await darkPage.waitForSelector("#ns-input");
      await darkPage.waitForFunction(() => document.querySelectorAll("#orgs li").length === 3);
      check(await darkPage.evaluate(() => getComputedStyle(document.body).backgroundColor) === "rgb(14, 13, 12)", `${label}: the page follows a dark system setting`);
      if (SHOTS && label === "desktop") await darkPage.screenshot({ path: join(SHOTS, "0-landing-dark.png") });
      await axe(darkPage, `${label} landing page and help desk in the dark theme`);
      await dark.close();

      // A listed site that cannot be read is skipped with a visible note, and the rest of the help desk still works.
      const broken = await context.newPage();
      await broken.setViewportSize({ width: 320, height: 640 });
      await broken.route(`${ORGS}riverside-commons/services.json`, (route) => route.abort());
      // A long site address, as real ones are, which does not answer.
      await broken.route(`${HUB}directory.json`, async (route) => {
        const listed = await (await route.fetch()).json();
        listed.sites.push({ url: `${ORGS}neighborhood-community-food-pantry-and-free-clothing-closet/` });
        await route.fulfill({ json: listed });
      });
      await broken.goto(HUB);
      await broken.waitForFunction(() => document.querySelectorAll("#orgs li").length === 2 && document.querySelectorAll("#skipped li").length === 2);
      const skippedNote = await broken.locator("#skipped").innerText();
      const brokenWidth = await broken.evaluate(() => document.documentElement.scrollWidth);
      check(/riverside-commons\/: services\.json could not be read/.test(skippedNote) && brokenWidth <= 320,
        `${label}: an unreadable site is skipped with a visible note that fits a 320px screen (${brokenWidth}px wide)`);
      await broken.close();

      // Without its directory, the page says so and the search form and the agent's action report it instead of failing.
      const lost = await context.newPage();
      /** @type {string[]} */
      const lostErrors = [];
      lost.on("pageerror", (e) => lostErrors.push(e.message));
      await lost.route(`${HUB}directory.json`, (route) => route.fulfill({ status: 404, body: "missing" }));
      await lost.goto(HUB);
      await lost.waitForFunction(() => /could not be loaded/.test(document.querySelector("#results")?.textContent ?? ""));
      await lost.click("#search button[type=submit]");
      const agentAnswer = await lost.evaluate(() => /** @type {any} */ (window).openDoor.find({ query: "food" }));
      check(lostErrors.length === 0 && agentAnswer?.ok === false && /could not be loaded/.test(agentAnswer.reason ?? "") && /could not be loaded/.test(await lost.locator("#results").innerText()),
        `${label}: without its directory the help desk says so, and searching reports it instead of throwing (${JSON.stringify({ lostErrors, agentAnswer })})`);
      await lost.close();

      // An overnight shelter, published as two openings a night, at 02:00 on a Saturday on the organization's clock.
      const night = await context.newPage();
      await night.clock.setFixedTime(new Date("2026-12-05T10:00:00Z"));
      await night.route(`${ORGS}riverside-commons/services.json`, async (route) => {
        const facts = await (await route.fetch()).json();
        facts.services.push({
          id: "night-beds", name: "Night beds", category: "shelter", description: "", eligibility: "", notes: "", languages: ["en"], id_required: false, cost: "free",
          hours: [{ day: "fri", open: "20:00", close: "24:00" }, { day: "sat", open: "00:00", close: "06:00" }, { day: "sat", open: "20:00", close: "24:00" }, { day: "sun", open: "00:00", close: "06:00" }],
        });
        await route.fulfill({ json: facts });
      });
      await night.goto(HUB);
      await night.waitForFunction(() => document.querySelectorAll("#orgs li").length === 3);
      await night.selectOption("#f-category", "shelter");
      await night.selectOption("#f-day", "now");
      await night.click("#search button[type=submit]");
      await night.waitForSelector("#results .card");
      const nowHours = await night.locator("#results .card .hours li").allInnerTexts();
      await night.selectOption("#f-day", "sat");
      await night.click("#search button[type=submit]");
      await night.waitForFunction(() => document.querySelectorAll("#results .card .hours li").length === 2);
      const satHours = await night.locator("#results .card .hours li").allInnerTexts();
      check(JSON.stringify(nowHours) === JSON.stringify(["Friday 20:00 to Saturday 06:00"]) && JSON.stringify(satHours) === JSON.stringify(["Friday 20:00 to Saturday 06:00", "Saturday 20:00 to Sunday 06:00"]),
        `${label}: at 02:00 an overnight shelter is open now as one night, and Saturday lists both nights it touches (${JSON.stringify({ nowHours, satHours })})`);
      await night.close();

      await page.selectOption("#f-category", "food");
      await page.selectOption("#f-day", "sat");
      await page.selectOption("#f-language", "es");
      await page.check("#f-noid");
      await page.click("#search button[type=submit]");
      await page.waitForSelector("#results .card");
      const formCards = await page.locator("#results .card h3").allInnerTexts();
      check(JSON.stringify(formCards) === JSON.stringify(["Grocery pantry", "Saturday produce table"]), `${label}: the no-model form finds the two Saturday food services ${JSON.stringify(formCards)}`);
      check(/You searched for Food, Saturday, Spanish, No ID needed: 2 of 9/.test(await page.locator("#results .summary").innerText()), `${label}: the form says what it searched for`);
      check(await page.locator("#results[aria-live], #results [aria-live]").count() === 0 && /You searched for Food, Saturday, Spanish, No ID needed: 2 of 9/.test(await page.locator("#results-status[role=status]").innerText()),
        `${label}: a screen reader hears the one-line summary of a search, not every card`);
      await page.evaluate(() => /** @type {any} */ (window).openDoor.find({ query: "food, but not Spanish, on saturday or sunday" }));
      const unused = await page.locator("#results .unused").innerText();
      check(/Not used: "spanish" \(said with a negative/.test(unused) && /Not used: "sunday" \(only one day/.test(unused), `${label}: the page says which words of a request the search did not use`);
      // The same page in Spanish: the switch sets the page's language, every text of the page's own changes,
      // the search reads Spanish, the choice is kept on reload for the visit, and English comes back.
      const es = await context.newPage();
      await es.goto(HUB);
      await es.waitForFunction(() => document.querySelectorAll("#orgs li").length === 3);
      const highlights = await es.evaluate(async () => {
        const desk = /** @type {any} */ (window).openDoor;
        await desk.find({ query: "food" });
        await desk.show({});
        await desk.find({ query: "food" });
        return document.querySelectorAll(".card.highlight").length;
      });
      await es.getByRole("button", { name: "Español" }).click();
      const highlightsAfter = await es.locator(".card.highlight").count();
      check(highlights === 0 && highlightsAfter === 0, `${label}: a new search clears the highlight, and switching language does not bring it back (${highlights}, ${highlightsAfter})`);
      await es.selectOption("#f-category", "food");
      await es.selectOption("#f-day", "sat");
      await es.selectOption("#f-language", "es");
      await es.check("#f-noid");
      await es.click("#search button[type=submit]");
      await es.waitForSelector("#results .card");
      const esCards = await es.locator("#results .card h3").allInnerTexts();
      const esSummary = await es.locator("#results .summary").innerText();
      const esCard = await es.locator("#results .card").first().innerText();
      check(await es.evaluate(() => document.documentElement.lang) === "es" && JSON.stringify(esCards) === JSON.stringify(formCards)
        && esSummary === "Usted buscó: Comida, Sábado, Español, No piden identificación. 2 de 9 servicios coinciden."
        && /Sábado de 09:00 a 12:00/.test(esCard) && /Idiomas: inglés, español/.test(esCard) && /No piden identificación/.test(esCard) && /Publicado por la organización/.test(esCard),
        `${label}: in Spanish the form finds the same services and the summary and cards are in Spanish (${JSON.stringify({ esSummary, esCard })})`);
      const untranslated = await es.evaluate(() => [...document.querySelectorAll("[data-i18n]")].filter((n) => /** @type {HTMLElement} */ (n).offsetParent !== null || n.tagName === "OPTION")
        .map((n) => n.textContent ?? "").filter((text) => /\b(the|and|your|search|services|organization)\b/i.test(text) && !/services\.json|find_services/.test(text)));
      check(untranslated.length === 0, `${label}: no text of the page's own is left in English in Spanish (${JSON.stringify(untranslated)})`);
      await es.evaluate(() => /** @type {any} */ (window).openDoor.find({ query: "comida, pero no en español, el sábado o el domingo" }));
      const esUnused = await es.locator("#results .unused").innerText();
      check(/No usado: "espanol" \(lo dijo en negativo/.test(esUnused) && /No usado: "domingo" \(se busca un solo día/.test(esUnused),
        `${label}: in Spanish the page says which words were not used, and why (${JSON.stringify(esUnused)})`);
      const esWidth = await es.evaluate(() => document.documentElement.scrollWidth);
      check(esWidth <= viewport.width, `${label}: the Spanish page has no horizontal scrolling (${esWidth}px wide)`);
      await axe(es, `${label} help desk in Spanish`);
      await es.reload();
      await es.waitForFunction(() => document.querySelectorAll("#orgs li").length === 3);
      const kept = await es.evaluate(() => [document.documentElement.lang, document.querySelector("#results-heading")?.textContent, document.querySelector(".lang-switch [aria-pressed=true]")?.textContent]);
      await es.getByRole("button", { name: "English" }).click();
      const back = await es.evaluate(() => [document.documentElement.lang, document.querySelector("#results-heading")?.textContent]);
      check(JSON.stringify(kept) === JSON.stringify(["es", "Servicios", "Español"]) && JSON.stringify(back) === JSON.stringify(["en", "Services"]),
        `${label}: the language is kept on reload for the visit, and English comes back (${JSON.stringify({ kept, back })})`);
      await es.close();

      await page.reload();
      await page.waitForSelector("#ns-input");
      await page.waitForFunction(() => document.querySelectorAll("#orgs li").length === 3);

      const approved = await ask(page, QUESTION);
      check(approved === 3, `${label}: the runtime asked before contacting each of the 3 partner sites (${approved})`);
      const chat = await page.locator("#ns-msgs").innerText();
      check(/\(mock summary\)/.test(chat), `${label}: the scripted mock finished the turn and labelled its reply`);
      for (const network of ["linden_street_pantry", "eastgate_free_clinic", "riverside_commons"]) {
        check(chat.includes(`"network":"${network}"`), `${label}: the partner network ${network} ran from the other origin`);
      }
      check(chat.includes("#find_services") && chat.includes('"status":"succeeded"'), `${label}: website_find_services ran on the page`);
      const cards = await page.locator("#results .card h3").allInnerTexts();
      check(JSON.stringify(cards) === JSON.stringify(["Grocery pantry", "Saturday produce table"]), `${label}: the agent's search put the same two cards on the page`);
      check(/The assistant searched for Food, Saturday, Spanish, No ID needed/.test(await page.locator("#results .summary").innerText()), `${label}: the cards say the assistant searched, and for what`);
      check(await page.locator("#results .card.highlight").count() === 1, `${label}: website_show_service highlighted one card`);
      const ring = await page.evaluate(() => {
        const rgb = (/** @type {string} */ c) => (c.match(/\d+/g) ?? []).slice(0, 3).map(Number);
        const lum = (/** @type {number[]} */ c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const card = /** @type {Element} */ (document.querySelector("#results .card.highlight"));
        const ringColor = lum(rgb(getComputedStyle(card).boxShadow));
        const around = lum(rgb(getComputedStyle(/** @type {Element} */ (document.querySelector("#results-panel"))).backgroundColor));
        return { ratio: (Math.max(ringColor, around) + 0.05) / (Math.min(ringColor, around) + 0.05), status: document.querySelector("#results-status")?.textContent };
      });
      check(ring.ratio >= 3 && ring.status === "Showing Grocery pantry at Linden Street Pantry.", `${label}: the highlighted card stands out at 3:1 or more and is announced (${ring.ratio.toFixed(2)}:1, "${ring.status}")`);
      // Headless Chromium may finish a smooth scroll at once, so the scroll behaviour show_service asks for is recorded too.
      const scrollAsked = () => page.evaluate(async () => {
        /** @type {unknown[]} */
        const asked = [];
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (/** @type {any} */ options) {
          asked.push(options?.behavior);
          return original.call(this, options);
        };
        try {
          window.scrollTo(0, 0);
          await /** @type {any} */ (window).openDoor.show({});
        } finally {
          Element.prototype.scrollIntoView = original;
        }
        const card = /** @type {Element} */ (document.querySelector("#results .card.highlight"));
        const box = card.getBoundingClientRect();
        return { asked, inView: box.top >= 0 && box.top < window.innerHeight, transition: getComputedStyle(card).transitionDuration };
      });
      await page.emulateMedia({ reducedMotion: "reduce" });
      const still = await scrollAsked();
      await page.emulateMedia({ reducedMotion: null });
      const moving = await scrollAsked();
      check(still.inView && still.transition === "0s" && JSON.stringify(still.asked) === JSON.stringify(["auto"]) && JSON.stringify(moving.asked) === JSON.stringify(["smooth"]),
        `${label}: with reduced motion, show_service jumps to the card and nothing animates, and without it the scroll is smooth (${JSON.stringify({ still, moving })})`);
      check(await page.locator("#results .card .source a").first().getAttribute("href") === `${ORGS}linden-street-pantry/services.json`, `${label}: each card links the organization's own services.json`);
      if (SHOTS) {
        await page.locator("#results-panel").scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(SHOTS, label === "desktop" ? "2-agent-results.png" : "6-phone-results.png") });
        if (label === "desktop") {
          await page.locator("#assistant").scrollIntoViewIfNeeded();
          await page.locator("#assistant").screenshot({ path: join(SHOTS, "3-agent-chat.png") });
        }
      }
      await axe(page, `${label} help desk`);
      check((await unnamedControls(page, "#search")).length === 0, `${label}: every search form control has a name`);
      await page.focus("#f-category");
      const outline = await page.evaluate(() => getComputedStyle(/** @type {Element} */ (document.activeElement)).outlineStyle);
      check(outline !== "none", `${label}: keyboard focus is visible (${outline})`);

      // The two views: the switch marks every place an agent can act on the same page, and hides nothing.
      const textBefore = await page.locator("#results").innerText();
      await page.click("[data-view-toggle]");
      const agentView = await page.evaluate(() => ({
        view: document.documentElement.dataset.view,
        checked: document.querySelector("[data-view-toggle]")?.getAttribute("aria-checked"),
        notes: [...document.querySelectorAll(".agent-note")].filter((n) => /** @type {HTMLElement} */ (n).offsetParent !== null).map((n) => n.textContent ?? ""),
        published: document.querySelector("#published")?.textContent ?? "",
      }));
      const textAfter = await page.locator("#results").innerText();
      check(agentView.view === "agent" && agentView.checked === "true"
        && agentView.notes.length === 7
        && agentView.notes.some((n) => /^website_find_services sets these same four filters/.test(n))
        && agentView.notes.some((n) => /^website_show_service can highlight this card with org_id linden-street-pantry service_id /.test(n))
        && ["linden_street_pantry", "eastgate_free_clinic", "riverside_commons"].every((net) => agentView.notes.some((n) => n.startsWith(`${net} is this organization's own agent network`)))
        && /website_find_services website_show_service/.test(agentView.published) && /agent-manifest\.json help_desk\.network\.json directory\.json/.test(agentView.published)
        && textAfter.startsWith(textBefore.split("\n")[0]),
        `${label}: the agent view marks the form, both cards, the chat and the 3 organization networks, and lists the actions and files from the manifest (${JSON.stringify(agentView)})`);
      const agentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      check(agentWidth <= viewport.width, `${label}: the agent view has no horizontal scrolling (${agentWidth}px wide)`);
      await axe(page, `${label} help desk in the agent view`);
      await page.getByRole("button", { name: "Español" }).click();
      const esNotes = await page.evaluate(() => [...document.querySelectorAll(".agent-note, #published, #view-caption")].filter((n) => /** @type {HTMLElement} */ (n).offsetParent !== null)
        .map((n) => (n.textContent ?? "").replace(/\S*(_|\.json)\S*/g, "")).filter((text) => /\b(the|and|your|search|services|organization|agent can)\b/i.test(text)));
      check(esNotes.length === 0 && await page.locator("[data-view-toggle]").getAttribute("aria-label") === "Mostrar dónde puede actuar un agente en esta página",
        `${label}: in Spanish the agent view's notes are in Spanish (${JSON.stringify(esNotes)})`);
      await page.getByRole("button", { name: "English" }).click();
      await page.click("[data-view-toggle]");
      check(await page.evaluate(() => document.documentElement.dataset.view) === "person" && await page.locator(".agent-note:visible").count() === 0,
        `${label}: the switch turns the agent view off again`);

      // An organization's own site.
      await page.goto(`${ORGS}linden-street-pantry/`);
      await page.waitForFunction(() => /Assistant connected/.test(document.querySelector("#assistant-status")?.textContent ?? ""));
      check(await page.locator(".service").count() === 2, `${label}: the organization page shows its 2 services without the assistant`);
      const orgWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      check(orgWidth <= viewport.width, `${label}: the organization page has no horizontal scrolling (${orgWidth}px wide)`);
      await ask(page, "When are you open on Saturday?");
      const orgChat = await page.locator("#ns-msgs").innerText();
      check(/\(mock summary\)/.test(orgChat) && orgChat.includes("#get_services") && orgChat.includes("Grocery pantry"), `${label}: the organization's own assistant called website_get_services and got its facts`);
      await axe(page, `${label} organization page`);
      if (SHOTS && label === "desktop") await page.screenshot({ path: join(SHOTS, "5-organization-page.png"), fullPage: false });

      // The kit.
      await page.goto(`${HUB}kit/`);
      await page.waitForFunction(() => /things? to fix/.test(document.querySelector("#check")?.textContent ?? ""));
      check(await page.locator("#problems li").count() > 0, `${label}: the empty kit form lists what to fix`);
      check(await page.locator("#org-timezone option[value=UTC]").count() === 1, `${label}: the kit offers UTC, which the schema accepts`);
      const kitWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      check(kitWidth <= viewport.width, `${label}: the kit has no horizontal scrolling (${kitWidth}px wide)`);
      check(await page.inputValue("#s0-cost") === "" && /Service 1, cost: choose what it costs/.test(await page.locator("#problems").innerText()),
        `${label}: the kit publishes no cost the volunteer did not choose`);
      check((await unnamedControls(page, "#kit-form")).length === 0, `${label}: every kit form control has a name`);
      await page.fill("#org-name", "家庭食物银行");
      await page.waitForFunction(() => /Organization id: the name has/.test(document.querySelector("#problems")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
      check(/Organization id: the name has no letters a to z or digits to make an id from, so type a short id/.test(await page.locator("#problems").innerText()),
        `${label}: a name in another script asks the volunteer for a short id in plain words`);
      await page.click("#add-service");
      await page.click("#add-service");
      await page.getByRole("button", { name: "Remove service 1", exact: true }).click();
      const legends = await page.locator(".service-form > legend").allInnerTexts();
      const removeNames = await page.locator(".service-form > button.secondary").allInnerTexts();
      check(JSON.stringify(legends) === JSON.stringify(["Service 1", "Service 2"]) && JSON.stringify(removeNames) === JSON.stringify(["Remove service 1", "Remove service 2"]),
        `${label}: after a service is removed, the services are numbered as the problem list numbers them (${JSON.stringify(legends)})`);
      await page.fill("#org-website", "https://my-real-pantry.example/");
      await page.click("#example");
      await page.waitForFunction(() => /^Ready/.test(document.querySelector("#check")?.textContent ?? ""));
      check(await page.inputValue("#org-website") === "", `${label}: the example replaces every organization field, so no earlier entry ends up in it`);
      const readyWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      check(readyWidth <= viewport.width, `${label}: the kit with its file list showing has no horizontal scrolling (${readyWidth}px wide)`);
      // A night shelter's hours, entered as a closing time earlier than the opening time.
      const nightKit = await context.newPage();
      await nightKit.goto(`${HUB}kit/`);
      await nightKit.click("#example");
      await nightKit.waitForFunction(() => /^Ready/.test(document.querySelector("#check")?.textContent ?? ""));
      await nightKit.fill("#s0-fri-open", "20:00");
      await nightKit.fill("#s0-fri-close", "06:00");
      await nightKit.waitForFunction(() => /"day": "sat",\s*"open": "00:00",\s*"close": "06:00"/.test(document.querySelector("#previews pre")?.textContent ?? ""));
      const nightNote = await nightKit.locator("#s0-fri-night").innerText();
      const nightReady = await nightKit.locator("#check").innerText();
      await nightKit.fill("#s0-sat-open", "05:00");
      await nightKit.fill("#s0-sat-close", "12:00");
      await nightKit.waitForFunction(() => /overlaps/.test(document.querySelector("#problems")?.textContent ?? ""));
      const overlap = await nightKit.locator("#problems a").first();
      check(nightNote === "closes Saturday morning" && /^Ready/.test(nightReady) && /Service 1, Saturday: overlaps another opening that day, or a night that runs on from the day before\./.test(await overlap.innerText()) && await overlap.getAttribute("href") === "#s0-sat-open",
        `${label}: the kit takes a night as a closing time before the opening time, says it closes the next morning, publishes it either side of midnight, and points an overlap at its box`);
      await nightKit.close();

      // A pantry open 9 to 12 and 4 to 7 on Saturday: the second opening's boxes appear when asked for.
      const twoKit = await context.newPage();
      await twoKit.goto(`${HUB}kit/`);
      await twoKit.click("#example");
      await twoKit.waitForFunction(() => /^Ready/.test(document.querySelector("#check")?.textContent ?? ""));
      const hiddenBefore = await twoKit.locator("#s0-sat-open2").isHidden();
      await twoKit.getByLabel("Some days have a second opening").check();
      await twoKit.fill("#s0-sat-open", "09:00");
      await twoKit.fill("#s0-sat-close", "12:00");
      await twoKit.getByLabel("Saturday opens again").fill("16:00");
      await twoKit.getByLabel("Saturday closes again").fill("19:00");
      await twoKit.waitForFunction(() => /"day": "sat",\s*"open": "16:00",\s*"close": "19:00"/.test(document.querySelector("#previews pre")?.textContent ?? ""));
      const twoReady = await twoKit.locator("#check").innerText();
      const twoNamed = (await unnamedControls(twoKit, "#kit-form")).length;
      const twoWidth = await twoKit.evaluate(() => document.documentElement.scrollWidth);
      await twoKit.getByLabel("Some days have a second opening").uncheck();
      await twoKit.waitForFunction(() => !/"open": "16:00"/.test(document.querySelector("#previews pre")?.textContent ?? ""));
      check(hiddenBefore && /^Ready/.test(twoReady) && twoNamed === 0 && twoWidth <= viewport.width && await twoKit.locator("#s0-sat-open2").isHidden(),
        `${label}: the kit takes two openings on one day behind a checkbox, publishes both, and drops the second when the checkbox is cleared (${JSON.stringify({ hiddenBefore, twoReady, twoNamed, twoWidth })})`);
      await twoKit.close();

      // The kit in Spanish, chosen on the help desk and carried to the kit through its link.
      const esKit = await context.newPage();
      const esKitErrors = watch(esKit);
      await esKit.goto(HUB);
      await esKit.waitForFunction(() => document.querySelectorAll("#orgs li").length === 3);
      await esKit.getByRole("button", { name: "Español" }).click();
      await esKit.getByRole("link", { name: "Publique su organización" }).click();
      await esKit.waitForFunction(() => /cosas? que corregir/.test(document.querySelector("#check")?.textContent ?? ""));
      const esKitHead = await esKit.evaluate(() => [document.documentElement.lang, document.title, document.querySelector("h1")?.textContent, document.querySelector(".lang-switch [aria-pressed=true]")?.textContent]);
      const esKitProblems = await esKit.locator("#problems").innerText();
      check(JSON.stringify(esKitHead) === JSON.stringify(["es", "Kit de Open Door - publique su organización como sitio web agéntico", "Publique su organización", "Español"])
        && /Servicio 1, costo: elija cuánto cuesta\./.test(esKitProblems) && /Servicio 1, tipo de ayuda: elija el tipo de ayuda\./.test(esKitProblems),
        `${label}: the language chosen on the help desk carries to the kit, which shows its problems in Spanish (${JSON.stringify({ esKitHead, esKitProblems })})`);
      await esKit.fill("#org-phone", "llame");
      await esKit.waitForFunction(() => /Teléfono de la organización/.test(document.querySelector("#problems")?.textContent ?? ""));
      check(/Teléfono de la organización: solo puede tener números, espacios y \+ \( \) \. \/ -\./.test(await esKit.locator("#problems").innerText()),
        `${label}: a validator message that has no plainer wording is shown in Spanish too`);
      await esKit.getByRole("button", { name: "Llenar con un ejemplo" }).click();
      await esKit.waitForFunction(() => /^Listo/.test(document.querySelector("#check")?.textContent ?? ""));
      await esKit.getByLabel("Algunos días abren dos veces").check();
      await esKit.getByLabel("Viernes, apertura").fill("20:00");
      await esKit.getByLabel("Viernes, cierre").fill("06:00");
      await esKit.getByLabel("Sábado, segunda apertura").fill("16:00");
      await esKit.getByLabel("Sábado, segundo cierre").fill("19:00");
      await esKit.waitForFunction(() => /"open": "16:00"/.test(document.querySelector("#previews pre")?.textContent ?? ""));
      const esNight = await esKit.locator("#s0-fri-night").innerText();
      const esOwn = await esKit.locator("#own-text").innerText();
      const esUntranslated = await esKit.evaluate(() => [...document.querySelectorAll("[data-i18n]")].filter((n) => /** @type {HTMLElement} */ (n).offsetParent !== null || n.tagName === "OPTION")
        .map((n) => n.textContent ?? "").filter((text) => /\b(the|and|your|to|opens|closes|service|files|choose|name)\b/i.test(text) && !/services\.json/.test(text)));
      const esKitNamed = (await unnamedControls(esKit, "#kit-form")).length;
      const esKitWidth = await esKit.evaluate(() => document.documentElement.scrollWidth);
      check(esNight === "cierra el sábado por la mañana" && /nunca se traduce/.test(esOwn) && esUntranslated.length === 0 && esKitNamed === 0 && esKitWidth <= viewport.width,
        `${label}: the kit in Spanish has Spanish labels, night note and file list, says the organization's own text is not translated, names every control and fits the screen (${JSON.stringify({ esNight, esUntranslated, esKitNamed, esKitWidth })})`);
      await axe(esKit, `${label} kit in Spanish`);
      await esKit.getByRole("button", { name: "English" }).click();
      const enAgain = await esKit.evaluate(() => [document.documentElement.lang, document.querySelector("#check")?.textContent, document.querySelector("#s0-fri-night")?.textContent,
        /** @type {HTMLInputElement} */ (document.querySelector("#org-name")).value, /** @type {HTMLInputElement} */ (document.querySelector("#s0-sat-open2")).value]);
      check(enAgain[0] === "en" && /^Ready/.test(enAgain[1] ?? "") && enAgain[2] === "closes Saturday morning" && enAgain[3] === "Maple Avenue Community Fridge" && enAgain[4] === "16:00",
        `${label}: switching the kit back to English keeps everything typed (${JSON.stringify(enAgain)})`);
      check(esKitErrors.length === 0, `${label}: the help desk and kit in Spanish log no error (${JSON.stringify(esKitErrors)})`);
      await esKit.close();
      await axe(page, `${label} kit`);
      if (SHOTS && label === "desktop") await page.screenshot({ path: join(SHOTS, "4-kit.png") });
      if (label === "desktop") {
        const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
        const zipPath = join(scratch, "site.zip");
        await download.saveAs(zipPath);
        execFileSync("unzip", ["-q", zipPath, "-d", join(scratch, "kit")]);
        const site = join(scratch, "kit", "maple-avenue-community-fridge");
        const runtimeFiles = (await readdir(join(site, "runtime"), { recursive: true })).length;
        check(runtimeFiles >= (await readdir(RUNTIME_DIR, { recursive: true })).length, "the kit's ZIP unzips into a site with the whole runtime");
        await writeFile(join(scratch, "maple_avenue_community_fridge.hocon"), await readFile(join(site, "maple_avenue_community_fridge.network.json")));
        const built = await node(join(ROOT, "upstream/agentify-website/scripts/build_network.mjs"), [join(scratch, "maple_avenue_community_fridge.hocon"), "--manifest", join(site, "agent-manifest.json"), "--runtime", join(site, "runtime"), "--out", join(site, "maple_avenue_community_fridge.network.json"), "--check"]);
        check(/OK: these files are up to date/.test(built), "the upstream builder finds nothing to change in the kit's download");
        servers.push(await serve(site, "/", KIT_PORT));
        const partner = await node(join(ROOT, "upstream/agentify-website/scripts/check_partner.mjs"), [`http://127.0.0.1:${KIT_PORT}/maple_avenue_community_fridge`, "--origin", new URL(HUB).origin]);
        check(/^OK: /m.test(partner), "the upstream partner checker accepts the kit's download as a partner");
        await page.goto(`http://127.0.0.1:${KIT_PORT}/`);
        await page.waitForFunction(() => /Assistant connected/.test(document.querySelector("#assistant-status")?.textContent ?? ""));
        await ask(page, "Is the fridge open on Friday?");
        check((await page.locator("#ns-msgs").innerText()).includes("Community fridge"), "the downloaded site's own assistant answers from its published facts");

        // The download is taken from the form as it is at the click, and stays one organization's site.
        const dl = await context.newPage();
        /** @type {string[]} */
        const dlErrors = [];
        dl.on("pageerror", (e) => dlErrors.push(e.message));
        await dl.goto(`${HUB}kit/`);
        await dl.click("#example");
        await dl.waitForFunction(() => /^Ready/.test(document.querySelector("#check")?.textContent ?? ""));
        /** @param {import("playwright-core").Download} download @param {string} name */
        const zipEntries = async (download, name) => {
          const zipFile = join(scratch, name);
          await download.saveAs(zipFile);
          execFileSync("unzip", ["-q", "-o", zipFile, "-d", join(scratch, name.replace(/\.zip$/, ""))]);
          return { names: execFileSync("unzip", ["-Z1", zipFile], { encoding: "utf8" }).trim().split("\n"), dir: join(scratch, name.replace(/\.zip$/, "")) };
        };
        // An edit made just before the click, before the form's own update has run.
        const [fresh] = await Promise.all([dl.waitForEvent("download"), dl.evaluate(() => {
          const name = /** @type {HTMLInputElement} */ (document.querySelector("#org-name"));
          name.value = "Birch Street Fridge";
          name.dispatchEvent(new Event("input", { bubbles: true }));
          /** @type {HTMLButtonElement} */ (document.querySelector("#download")).click();
        })]);
        const freshZip = await zipEntries(fresh, "fresh.zip");
        const freshFacts = JSON.parse(await readFile(join(freshZip.dir, "birch-street-fridge", "services.json"), "utf8"));
        check(fresh.suggestedFilename() === "birch-street-fridge-site.zip" && freshZip.names.every((n) => n.startsWith("birch-street-fridge/")) && freshFacts.org.name === "Birch Street Fridge",
          `the kit's download has an edit made just before the click (${JSON.stringify({ file: fresh.suggestedFilename(), first: freshZip.names[0], name: freshFacts.org.name })})`);
        const invalidDownload = dl.waitForEvent("download", { timeout: 1500 }).then(() => true, () => false);
        await dl.evaluate(() => {
          const name = /** @type {HTMLInputElement} */ (document.querySelector("#org-name"));
          name.value = "";
          name.dispatchEvent(new Event("input", { bubbles: true }));
          /** @type {HTMLButtonElement} */ (document.querySelector("#download")).click();
        });
        check(!(await invalidDownload) && /to fix/.test(await dl.locator("#check").innerText()), "the kit downloads nothing when an edit just before the click makes the form invalid");
        await dl.fill("#org-name", "Birch Street Fridge");
        await dl.waitForFunction(() => /^Ready/.test(document.querySelector("#check")?.textContent ?? ""));
        // The organization renamed while the runtime files are still arriving.
        const RUNTIME_ROUTE = `${HUB}runtime/**`;
        /** @type {() => void} */
        let release = () => {};
        const held = new Promise((resolve) => { release = () => resolve(undefined); });
        /** @type {() => void} */
        let arrived = () => {};
        const holding = new Promise((resolve) => { arrived = () => resolve(undefined); });
        await dl.route(RUNTIME_ROUTE, async (route) => {
          arrived();
          await held;
          await route.continue();
        });
        const renamedDownload = dl.waitForEvent("download");
        await dl.click("#download");
        await holding;
        await dl.fill("#org-name", "Cedar Lane Fridge");
        await dl.waitForFunction(() => /cedar_lane_fridge/.test(document.querySelector("#files")?.textContent ?? ""));
        release();
        const renamed = await renamedDownload;
        const renamedZip = await zipEntries(renamed, "renamed.zip");
        const renamedStatus = await dl.locator("#download-status").innerText();
        check(renamed.suggestedFilename() === "birch-street-fridge-site.zip" && renamedZip.names.every((n) => n.startsWith("birch-street-fridge/"))
          && renamedZip.names.some((n) => n.startsWith("birch-street-fridge/runtime/")) && renamedStatus.includes("birch-street-fridge-site.zip"),
          `a rename while the runtime arrives leaves the download one organization's site, named for the organization at the click (${JSON.stringify({ file: renamed.suggestedFilename(), status: renamedStatus, folders: [...new Set(renamedZip.names.map((n) => n.split("/")[0]))] })})`);
        await dl.unroute(RUNTIME_ROUTE);
        // A runtime file whose transfer fails.
        await dl.route(RUNTIME_ROUTE, (route) => route.abort("failed"));
        await dl.click("#download");
        await dl.waitForFunction(() => /Could not fetch runtime\//.test(document.querySelector("#download-status")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
        const failedStatus = await dl.locator("#download-status").innerText();
        check(/^Could not fetch runtime\/\S+: the connection failed\. Nothing was downloaded; try again\.$/.test(failedStatus) && dlErrors.length === 0,
          `a runtime file that cannot be fetched is reported and leaves no uncaught error (${JSON.stringify({ failedStatus, dlErrors })})`);
        await dl.unroute(RUNTIME_ROUTE);
        const [retried] = await Promise.all([dl.waitForEvent("download"), dl.click("#download")]);
        check(retried.suggestedFilename() === "cedar-lane-fridge-site.zip", "the kit's download works again on the next click once the runtime can be fetched");
        await dl.close();
      }
      check(problems.length === 0, `${label}: no console errors or failed requests${problems.length ? `\n  ${problems.join("\n  ")}` : ""}`);
      await context.close();
    }

    // The layout GitHub Pages serves: the organizations under the help desk, on the same origin.
    const sameOut = join(ROOT, ".cache", "e2e-dist-same-origin");
    const same = `http://127.0.0.1:${SAME_PORT}/open-door/`;
    await rm(sameOut, { recursive: true, force: true });
    execFileSync(process.execPath, [join(ROOT, "scripts/build.mjs")], { env: { ...process.env, OUT_DIR: sameOut, SITE_URL: same, ORGS_URL: "" }, stdio: "ignore" });
    servers.push(await serve(sameOut, "/open-door/", SAME_PORT));
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const problems = watch(page);
    await page.goto(same);
    await page.waitForSelector("#ns-input");
    await page.waitForFunction(() => document.querySelectorAll("#orgs li").length === 3);
    const approved = await ask(page, QUESTION);
    const chat = await page.locator("#ns-msgs").innerText();
    check(approved === 0 && ["linden_street_pantry", "eastgate_free_clinic", "riverside_commons"].every((n) => chat.includes(`"network":"${n}"`)), "same origin: the partner networks run without a consent prompt, as the runtime treats them as this site");
    check((await page.locator("#results .card").count()) === 2, "same origin: the agent's search puts the two cards on the page");
    check(problems.length === 0, `same origin: no console errors or failed requests${problems.length ? `\n  ${problems.join("\n  ")}` : ""}`);
    await context.close();
  } finally {
    await browser.close();
    for (const s of servers) /** @type {import("node:http").Server} */ (s).close();
    await rm(scratch, { recursive: true, force: true });
  }
  console.log(`\nAll ${checks} browser checks passed.`);
}

await main();
