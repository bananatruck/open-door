#!/usr/bin/env node
// Records the demo video from a production build in headless Chromium, frame by frame.
//
// It builds the GitHub Pages layout (organizations under the help desk, one origin) into
// .cache/video-dist, serves it on 127.0.0.1, walks through the scenes below taking screenshots at
// 1920x1080, draws each scene's caption into the page as a bar at the bottom, and encodes the frames
// with ffmpeg. It also writes the captions as SubRip (.srt) with the same timings.
//
// node scripts/record-demo.mjs <out-dir>   writes <out-dir>/demo.mp4, demo.srt and thumbnail.png
// Every caption describes what is on screen at that moment in this build; nothing is typed by hand.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { ROOT } from "./runtime-files.mjs";
import { serve } from "./serve.mjs";

const OUT = resolve(process.argv[2] ?? join(ROOT, ".cache", "video"));
const PORT = 4191;
const FPS = 12;
const SITE = `http://127.0.0.1:${PORT}/open-door/`;
const DIST = join(ROOT, ".cache", "video-dist");
const FRAMES = join(ROOT, ".cache", "video-frames");
const QUESTION = "Where can I get groceries on Saturday without ID? I speak Spanish.";
const CHROMIUM = process.env.CHROMIUM ?? ["/opt/pw-browsers/chromium-1243/chrome-linux64/chrome"].find((p) => existsSync(p));

/** @type {Array<{ file: string, seconds: number, caption: string }>} */
const shots = [];
let index = 0;

/**
 * Show a caption, take one frame and hold it for a number of seconds.
 * @param {import("playwright-core").Page} page
 * @param {string} caption
 * @param {number} seconds
 */
async function shot(page, caption, seconds) {
  await page.evaluate((text) => {
    let bar = document.getElementById("demo-caption");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "demo-caption";
      bar.setAttribute("aria-hidden", "true");
      bar.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99999;background:rgba(15,20,25,.9);color:#fff;font:600 24px/1.35 system-ui,sans-serif;padding:14px 48px;text-align:center";
      document.body.append(bar);
    }
    bar.textContent = text;
  }, caption);
  const file = join(FRAMES, `${String(index++).padStart(3, "0")}.png`);
  await page.screenshot({ path: file });
  shots.push({ file, seconds, caption });
}

/** @param {import("playwright-core").Page} page @param {string} selector @param {number} [offset] */
async function scrollTo(page, selector, offset = 90) {
  await page.evaluate(([sel, off]) => {
    const node = document.querySelector(String(sel));
    if (node) window.scrollTo({ top: node.getBoundingClientRect().top + window.scrollY - Number(off), behavior: "instant" });
  }, [selector, offset]);
  await page.waitForTimeout(150);
}

/** @param {number} t seconds */
function srtTime(t) {
  const ms = Math.round(t * 1000);
  const pad = (/** @type {number} */ n, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

async function record() {
  await rm(DIST, { recursive: true, force: true });
  await rm(FRAMES, { recursive: true, force: true });
  await mkdir(FRAMES, { recursive: true });
  await mkdir(OUT, { recursive: true });
  execFileSync(process.execPath, [join(ROOT, "scripts/build.mjs")], { env: { ...process.env, OUT_DIR: DIST, SITE_URL: SITE, ORGS_URL: "" }, stdio: "ignore" });
  const server = await serve(DIST, "/open-door/", PORT);
  const browser = await chromium.launch({ executablePath: CHROMIUM });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 4 / 3, acceptDownloads: true });
    const page = await context.newPage();
    await page.goto(SITE);
    await page.waitForSelector("#ns-input");
    await page.waitForFunction(() => document.querySelectorAll("#orgs li").length === 3);

    await shot(page, "Open Door: a neighborhood help desk on the open agentic web. Free food, clinics, showers and classes.", 6);
    await shot(page, "Demo directory: the three organizations in it are fictional samples, and every page says so.", 5);
    await scrollTo(page, "#orgs-heading");
    await shot(page, "Each organization is its own agentic website: a page, a services.json file and an agent network.", 6);
    await scrollTo(page, "#assistant");
    await shot(page, "No AI key here, so the reference runtime's built-in scripted mock runs the agents. Its replies start with (mock).", 6);
    await page.fill("#ns-input", QUESTION);
    await shot(page, `The question: "${QUESTION}"`, 4);
    await page.click("#ns-send");
    await page.waitForFunction(() => document.querySelector(".ns-inputbar")?.getAttribute("data-turn-active") === "false" && document.querySelectorAll("#results .card").length > 0, null, { timeout: 30000 });
    await page.waitForTimeout(800);
    await scrollTo(page, "#results-heading");
    await shot(page, "The mock called each organization's agent network, then the page's find_services action.", 5);
    await shot(page, "find_services reads each organization's own services.json with plain code: 2 of 9 services match.", 6);
    await scrollTo(page, "#results .summary", 20);
    await shot(page, "Each filter is shown with the words it came from. show_service highlighted the first card.", 6);
    await scrollTo(page, "#results .card", 20);
    await shot(page, "Each card: hours, ID, languages, cost, and the source file with the date the organization updated it.", 7);

    await page.selectOption("#f-category", "health");
    await page.selectOption("#f-day", "sat");
    await page.check("#f-noid");
    await page.click("#search button[type=submit]");
    await page.waitForSelector("#results .summary");
    await scrollTo(page, "#search");
    await shot(page, "The same search works with no AI at all: health care on Saturday without ID.", 5);
    await scrollTo(page, "#results .summary", 20);
    await shot(page, "Nothing matches, so it says which single filter to drop to find something.", 6);

    await page.goto(`${SITE}kit/`);
    await page.waitForFunction(() => /things? to fix/.test(document.querySelector("#check")?.textContent ?? ""));
    await shot(page, "The Open Door kit: a volunteer fills in one form. Nothing typed is uploaded; the site is made in the browser.", 6);
    await scrollTo(page, ".output");
    await page.fill("#org-name", "Maple Avenue Community Fridge");
    await page.waitForTimeout(300);
    await shot(page, "Every problem is listed with a link to its field before the download is allowed.", 6);
    await page.click("#example");
    await page.waitForFunction(() => /^Ready/.test(document.querySelector("#check")?.textContent ?? ""));
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
    await download.saveAs(join(FRAMES, "kit-download.zip"));
    await page.waitForFunction(() => /Downloaded/.test(document.querySelector("#download-status")?.textContent ?? ""));
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, "Filled in: one ZIP with a complete agentic website and the unmodified runtime, for any static host.", 7);

    await page.goto(`${SITE}orgs/linden-street-pantry/`);
    await page.waitForFunction(() => /Assistant connected/.test(document.querySelector("#assistant-status")?.textContent ?? ""));
    await shot(page, "An organization's own site, made by the same generator: plain facts first, its own assistant below.", 6);
    await page.goto(SITE);
    await page.waitForSelector("#ns-input");
    await scrollTo(page, "#how-heading");
    await shot(page, "With your own AI key, a real model runs the same agents in your browser. Source: github.com/bananatruck/open-door (MIT).", 7);
    await context.close();
  } finally {
    await browser.close();
    server.close();
  }

  // Encode at 12 frames per second: each shot's screenshot is linked once per frame it is on screen,
  // so the timing is exact and matches the captions file. H.264, no audio.
  const seq = join(FRAMES, "seq");
  await mkdir(seq, { recursive: true });
  let frame = 0;
  for (const s of shots) {
    for (let i = 0; i < Math.round(s.seconds * FPS); i++) await symlink(s.file, join(seq, `${String(frame++).padStart(5, "0")}.png`));
  }
  const video = join(OUT, "demo.mp4");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(seq, "%05d.png"),
    "-vf", "scale=1920:1080:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-preset", "veryslow", "-crf", "30", "-tune", "stillimage",
    "-movflags", "+faststart", "-an", video]);
  let t = 0;
  const srt = shots.map((s, i) => {
    const line = `${i + 1}\n${srtTime(t)} --> ${srtTime(t + s.seconds)}\n${s.caption}\n`;
    t += s.seconds;
    return line;
  }).join("\n");
  await writeFile(join(OUT, "demo.srt"), srt);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", "46", "-i", video, "-frames:v", "1", "-vf", "scale=1280:720", join(OUT, "thumbnail.png")]);
  console.log(`Wrote ${video} (${t} s, ${shots.length} shots), demo.srt and thumbnail.png to ${OUT}`);
}

await record();
