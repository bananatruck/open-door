#!/usr/bin/env node
// Builds dist/: the hub (help desk), the kit, and one generated agentic site per sample organization.
// Every generated network is then checked by the vendored upstream network builder in --check mode,
// which fails when it finds an error or would write any file differently.
//
// SITE_URL  where dist/ is served, ending in "/" (default https://bananatruck.github.io/open-door/)
// OUT_DIR   where to write (default dist/)
// ORGS_URL  where dist/orgs/ is served, ending in "/" (default SITE_URL + "orgs/"); set it to a second
//           origin to serve the organizations as separate sites
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { validateFacts } from "../src/schema.js";
import { HUB_NETWORK, bridgeFiles, discoveryFiles, hubManifest, hubNetwork, json, networkName, orgSite } from "../src/generate.js";
import { ROOT, RUNTIME_DIR, listFiles } from "./runtime-files.mjs";

const UPSTREAM = join(ROOT, "upstream", "agentify-website");
const DIST = process.env.OUT_DIR || join(ROOT, "dist");

/** @param {string} name @param {string} fallback */
function baseUrl(name, fallback) {
  const value = process.env[name] || fallback;
  const url = new URL(value);
  if (!url.pathname.endsWith("/")) throw new Error(`${name} must end with "/": ${value}`);
  return url.href;
}

/** The font files the pages use, from their @fontsource packages: only the weights and the latin subset in use. */
export const FONTS = [
  ["space-grotesk", "space-grotesk-latin-500-normal.woff2"],
  ["dm-sans", "dm-sans-latin-400-normal.woff2"],
  ["dm-sans", "dm-sans-latin-600-normal.woff2"],
  ["jetbrains-mono", "jetbrains-mono-latin-400-normal.woff2"],
];

export const SITE_URL = baseUrl("SITE_URL", "https://bananatruck.github.io/open-door/");
export const ORGS_URL = baseUrl("ORGS_URL", new URL("orgs/", SITE_URL).href);

/** The template's shared rules, parsed with the runtime's own HOCON parser. */
async function templateRules() {
  const { parseHocon } = await import(pathToFileURL(join(RUNTIME_DIR, "hocon.js")).href);
  const template = parseHocon(await readFile(join(UPSTREAM, "templates", "network.hocon"), "utf8"));
  return template.commondefs.replacement_strings;
}

/** @param {string} dir @param {Record<string, string>} files */
async function writeFiles(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
}

/**
 * Run the upstream builder in --check mode on a generated site. It re-derives the network JSON, the
 * discovery files and the bridge from the network and the manifest, and fails if any differs.
 * @param {string} siteDir
 * @param {string} name
 */
async function upstreamCheck(siteDir, name) {
  const scratch = await mkdtemp(join(tmpdir(), "open-door-check-"));
  try {
    const hocon = join(scratch, `${name}.hocon`);
    await cp(join(siteDir, `${name}.network.json`), hocon);
    const output = execFileSync(process.execPath, [
      join(UPSTREAM, "scripts", "build_network.mjs"), hocon,
      "--manifest", join(siteDir, "agent-manifest.json"),
      "--runtime", RUNTIME_DIR,
      "--out", join(siteDir, `${name}.network.json`),
      "--check",
    ], { encoding: "utf8" });
    return output;
  } catch (error) {
    const e = /** @type {{ stdout?: string, stderr?: string }} */ (error);
    console.error(`Upstream check failed for ${siteDir}:\n${e.stdout ?? ""}${e.stderr ?? ""}`);
    throw new Error(`Upstream check failed for ${siteDir}`, { cause: error });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function build() {
  const { safeName } = await import(pathToFileURL(join(RUNTIME_DIR, "runner.js")).href);
  const { parseExternalAgent } = await import(pathToFileURL(join(RUNTIME_DIR, "kernel.js")).href);
  const rules = await templateRules();
  const bridgePage = await readFile(join(UPSTREAM, "templates", "bridge", "action-bridge.html"), "utf8");
  const config = JSON.parse(await readFile(join(ROOT, "site", "directory.config.json"), "utf8"));
  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });

  // The organizations, each a complete agentic site with its own copy of the runtime.
  const partners = [];
  const sites = [];
  for (const id of config.orgs) {
    const doc = JSON.parse(await readFile(join(ROOT, "orgs", `${id}.json`), "utf8"));
    const result = validateFacts(doc);
    if (!result.ok) throw new Error(`orgs/${id}.json: ${result.problems.map((p) => `${p.path} ${p.message}`).join("; ")}`);
    const dir = join(DIST, "orgs", id);
    await writeFiles(dir, orgSite(result.facts, { rules, bridgePage }));
    await cp(RUNTIME_DIR, join(dir, "runtime"), { recursive: true });
    const url = new URL(`${id}/`, ORGS_URL).href;
    const networkUrl = new URL(networkName(id), url).href;
    // The tool name the runtime gives this partner, so the instructions can name it.
    partners.push({ name: result.facts.org.name, url: networkUrl, tool: safeName(parseExternalAgent(networkUrl).agentName) });
    sites.push({ url });
  }

  // The hub: hand-written page files, generated agent files, the runtime and the directory.
  for (const file of ["index.html", "styles.css", "app.js", "i18n.js", "site-actions.js", "favicon.svg"]) {
    await cp(join(ROOT, "site", file), join(DIST, file));
  }
  for (const [pkg, file] of FONTS) {
    await mkdir(join(DIST, "fonts"), { recursive: true });
    await cp(join(ROOT, "node_modules", "@fontsource", pkg, "files", file), join(DIST, "fonts", file));
    // The SIL Open Font License asks for its text to travel with the font files.
    await cp(join(ROOT, "node_modules", "@fontsource", pkg, "LICENSE"), join(DIST, "fonts", `${pkg}-LICENSE.txt`));
  }
  // site/src is a symlink to src/ in the repository; dist gets a real copy.
  await cp(join(ROOT, "src"), join(DIST, "src"), { recursive: true });
  await cp(RUNTIME_DIR, join(DIST, "runtime"), { recursive: true });
  const info = { name: config.name, timezone: config.timezone, sample: config.sample };
  const manifest = hubManifest(info, partners.map((p) => new URL(p.url).origin));
  await writeFiles(DIST, {
    "agent-manifest.json": json(manifest),
    [`${HUB_NETWORK}.network.json`]: json(hubNetwork(info, partners, rules)),
    "links.json": json({ version: 1, networks: { [HUB_NETWORK]: {} } }),
    "directory.json": json({ version: 1, ...info, sites }),
    ...discoveryFiles(manifest),
    ...bridgeFiles(HUB_NETWORK, bridgePage),
  });

  // The kit: its page, and what it needs to generate a site in the browser.
  await cp(join(ROOT, "site", "kit"), join(DIST, "kit"), { recursive: true });
  await writeFiles(join(DIST, "kit"), {
    "template.json": json({ rules: { grounding_rules: rules.grounding_rules, peer_rules: rules.peer_rules, partner_rules: rules.partner_rules }, bridgePage, runtimeFiles: await listFiles(RUNTIME_DIR) }),
  });
  await writeFile(join(DIST, ".nojekyll"), "");

  const checks = [await upstreamCheck(DIST, HUB_NETWORK)];
  for (const id of config.orgs) checks.push(await upstreamCheck(join(DIST, "orgs", id), networkName(id)));
  return { checks, partners };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { checks, partners } = await build();
  for (const output of checks) console.log(output.trim().split("\n").filter((line) => !line.startsWith("  - /")).join("\n"));
  console.log(`Built ${DIST} for ${SITE_URL} with ${partners.length} organization sites under ${ORGS_URL}`);
}
