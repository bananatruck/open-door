// Loads a directory: its directory.json, then each listed organization's published services.json.
// A site that cannot be fetched or does not validate is skipped with its reason, never half-used.

import { isTimeZone, validateFacts } from "./schema.js";

export const MAX_SITES = 200;
export const MAX_BYTES = 256 * 1024;

/**
 * @typedef {import("./search.js").Site} Site
 * @typedef {{ url: string, reason: string }} Skipped
 * @typedef {{ name: string, timezone: string, sample: boolean }} DirectoryInfo
 * @typedef {{ info: DirectoryInfo, sites: Site[], skipped: Skipped[] }} Directory
 */

/**
 * A site URL may be https anywhere, or http on this computer for local testing.
 * @param {string} value
 */
export function allowedSiteUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password || url.search || url.hash || !url.pathname.endsWith("/")) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/** How long one file may take to arrive, so a site that never answers cannot hold up the help desk. */
export const TIMEOUT_MS = 15000;

/**
 * Fetch JSON without following redirects or sending credentials, within a size and a time limit.
 * @param {string} url
 * @param {typeof fetch} fetchImpl
 * @param {number} timeoutMs
 */
async function fetchJson(url, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`not received in full within ${timeoutMs / 1000} seconds`)), timeoutMs);
  let text;
  try {
    const response = await fetchImpl(url, { redirect: "error", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    text = await readLimited(response);
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    // A refused file (an HTTP error, or too large) may still be arriving: abort its transfer, which also
    // ends an unread body, and report the refusal rather than the abort.
    controller.abort(error);
    throw error;
  } finally {
    clearTimeout(timer);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("not valid JSON");
  }
}

/**
 * The body as UTF-8 text, read no further than MAX_BYTES, so a huge or endless file is never held whole.
 * @param {Response} response
 */
async function readLimited(response) {
  const tooLarge = () => new Error(`larger than ${MAX_BYTES} bytes`);
  if (Number(response.headers.get("content-length")) > MAX_BYTES) throw tooLarge();
  if (!response.body) return "";
  const reader = response.body.getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  // The same decoding as Response.text(): UTF-8, with a leading byte order mark removed.
  return new TextDecoder().decode(bytes);
}

/**
 * @param {string} directoryUrl
 * @param {typeof fetch} [fetchImpl]
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<Directory>}
 */
export async function loadDirectory(directoryUrl, fetchImpl = fetch, { timeoutMs = TIMEOUT_MS } = {}) {
  const doc = await fetchJson(directoryUrl, fetchImpl, timeoutMs);
  if (typeof doc !== "object" || doc === null || doc.version !== 1 || !Array.isArray(doc.sites)) {
    throw new Error("directory.json must be an object with version 1 and a sites list.");
  }
  if (typeof doc.name !== "string" || !doc.name.trim()) throw new Error("directory.json needs a name.");
  if (typeof doc.timezone !== "string" || !isTimeZone(doc.timezone)) throw new Error("directory.json needs an IANA time zone.");
  if (doc.sites.length > MAX_SITES) throw new Error(`directory.json lists more than ${MAX_SITES} sites.`);
  const info = { name: doc.name, timezone: doc.timezone, sample: doc.sample === true };

  /** @type {Array<{ site: Site } | { skip: Skipped }>} */
  const loaded = await Promise.all(doc.sites.map(async (/** @type {unknown} */ entry) => {
    const url = typeof entry === "object" && entry !== null && "url" in entry && typeof entry.url === "string" ? entry.url : "";
    if (!allowedSiteUrl(url)) {
      return { skip: { url: String(url), reason: "the site address must be https (or http on this computer) and end with /" } };
    }
    const source = new URL("services.json", url).href;
    try {
      const result = validateFacts(await fetchJson(source, fetchImpl, timeoutMs));
      if (!result.ok) {
        return { skip: { url, reason: `services.json does not validate: ${result.problems.slice(0, 3).map((p) => `${p.path} ${p.message}`).join("; ")}` } };
      }
      return { site: { source, facts: result.facts } };
    } catch (error) {
      return { skip: { url, reason: `services.json could not be read: ${error instanceof Error ? error.message : String(error)}` } };
    }
  }));
  // In the directory's order: the first site to publish an organization id keeps it, because the page
  // and the show_service action find a card by its organization and service ids.
  /** @type {Site[]} */
  const sites = [];
  /** @type {Skipped[]} */
  const skipped = [];
  const ids = new Set();
  for (const [i, item] of loaded.entries()) {
    if ("skip" in item) skipped.push(item.skip);
    else if (ids.has(item.site.facts.org.id)) {
      const entry = doc.sites[i];
      skipped.push({ url: entry.url, reason: `its organization id ${item.site.facts.org.id} is already listed by an earlier site` });
    } else {
      ids.add(item.site.facts.org.id);
      sites.push(item.site);
    }
  }
  return { info, sites, skipped };
}
