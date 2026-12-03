import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { MAX_BYTES, allowedSiteUrl, loadDirectory } from "../src/directory.js";
import { ROOT } from "../scripts/runtime-files.mjs";

const pantry = await readFile(join(ROOT, "orgs/linden-street-pantry.json"), "utf8");

/**
 * A fetch that serves a fixed map of URLs and records the options it was called with.
 * @param {Record<string, string | number>} routes body text, or an HTTP status
 */
function fakeFetch(routes) {
  /** @type {Array<{ url: string, init: RequestInit | undefined }>} */
  const calls = [];
  /** @type {typeof fetch} */
  const impl = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    const route = routes[url];
    if (route === undefined) return new Response("missing", { status: 404 });
    if (typeof route === "number") return new Response("", { status: route });
    return new Response(route, { status: 200 });
  };
  return { impl, calls };
}

const directory = (/** @type {unknown[]} */ sites) => JSON.stringify({ version: 1, name: "Desk", timezone: "America/Los_Angeles", sample: true, sites });

test("site URLs must be https, or http on this computer, and end with a slash", () => {
  assert.equal(allowedSiteUrl("https://pantry.example/"), true);
  assert.equal(allowedSiteUrl("http://127.0.0.1:4174/orgs/a/"), true);
  for (const url of ["http://pantry.example/", "https://pantry.example/x", "https://u:p@pantry.example/", "https://pantry.example/?q=1", "javascript:alert(1)", ""]) {
    assert.equal(allowedSiteUrl(url), false, url);
  }
});

test("loads every valid site and skips the rest with a reason", async () => {
  const bad = JSON.parse(pantry);
  bad.services[0].cost = "cheap";
  const { impl, calls } = fakeFetch({
    "https://hub.example/directory.json": directory([
      { url: "https://a.example/" }, { url: "https://b.example/" }, { url: "https://c.example/" }, { url: "http://d.example/" }, { url: "https://e.example/" },
    ]),
    "https://a.example/services.json": pantry,
    "https://b.example/services.json": JSON.stringify(bad),
    "https://c.example/services.json": 500,
    "https://e.example/services.json": "{not json",
  });
  const out = await loadDirectory("https://hub.example/directory.json", impl);
  assert.deepEqual(out.info, { name: "Desk", timezone: "America/Los_Angeles", sample: true });
  assert.deepEqual(out.sites.map((s) => s.source), ["https://a.example/services.json"]);
  assert.deepEqual(out.skipped.map((s) => s.url).sort(), ["http://d.example/", "https://b.example/", "https://c.example/", "https://e.example/"]);
  assert.match(out.skipped.find((s) => s.url === "https://b.example/")?.reason ?? "", /cost must be one of/);
  assert.match(out.skipped.find((s) => s.url === "https://c.example/")?.reason ?? "", /HTTP 500/);
  assert.match(out.skipped.find((s) => s.url === "https://e.example/")?.reason ?? "", /not valid JSON/);
  assert.ok(!calls.some((c) => c.url.startsWith("http://d.example")), "a refused address is never fetched");
  for (const call of calls) {
    assert.equal(call.init?.redirect, "error", "redirects are refused");
    assert.equal(call.init?.credentials, "omit");
  }
});

test("a second site that publishes an organization id already loaded is skipped, so no card or card id appears twice", async () => {
  const { impl } = fakeFetch({
    "https://hub.example/directory.json": directory([{ url: "https://a.example/" }, { url: "https://mirror.example/" }, { url: "https://a.example/" }]),
    "https://a.example/services.json": pantry,
    "https://mirror.example/services.json": pantry,
  });
  const out = await loadDirectory("https://hub.example/directory.json", impl);
  assert.deepEqual(out.sites.map((s) => s.source), ["https://a.example/services.json"], "the first listed site wins");
  assert.deepEqual(out.skipped.map((s) => s.url), ["https://mirror.example/", "https://a.example/"], "skipped sites keep the directory's order");
  for (const s of out.skipped) assert.match(s.reason, /organization id linden-street-pantry is already listed/);
});

test("an unreachable site and a site on another services.json version are skipped with their reasons, and the rest still load", async () => {
  const other = JSON.parse(pantry);
  other.version = 2;
  other.org.id = "other-pantry";
  const { impl: base } = fakeFetch({
    "https://hub.example/directory.json": directory([{ url: "https://down.example/" }, { url: "https://v2.example/" }, { url: "https://a.example/" }]),
    "https://a.example/services.json": pantry,
    "https://v2.example/services.json": JSON.stringify(other),
  });
  /** @type {typeof fetch} */
  const impl = async (input, init) => {
    if (String(input).startsWith("https://down.example/")) throw new TypeError("fetch failed");
    return base(input, init);
  };
  const out = await loadDirectory("https://hub.example/directory.json", impl);
  assert.deepEqual(out.sites.map((s) => s.facts.org.id), ["linden-street-pantry"]);
  assert.deepEqual(out.skipped, [
    { url: "https://down.example/", reason: "services.json could not be read: fetch failed" },
    { url: "https://v2.example/", reason: "services.json does not validate: $.version must be 1." },
  ]);
});

test("skips a services.json over the size limit", async () => {
  const { impl } = fakeFetch({
    "https://hub.example/directory.json": directory([{ url: "https://a.example/" }]),
    "https://a.example/services.json": " ".repeat(MAX_BYTES + 1),
  });
  const out = await loadDirectory("https://hub.example/directory.json", impl);
  assert.match(out.skipped[0].reason, /larger than/);
});

test("stops reading a services.json that never ends once it passes the size limit", { timeout: 5000 }, async () => {
  let pulled = 0;
  const endless = new ReadableStream({
    pull(controller) {
      pulled++;
      controller.enqueue(new TextEncoder().encode(" ".repeat(64 * 1024)));
    },
  });
  /** @type {typeof fetch} */
  const impl = async (input) => String(input).endsWith("directory.json")
    ? new Response(directory([{ url: "https://a.example/" }]))
    : new Response(endless);
  const out = await loadDirectory("https://hub.example/directory.json", impl);
  assert.match(out.skipped[0].reason, /larger than/);
  assert.ok(pulled <= MAX_BYTES / (64 * 1024) + 2, `read ${pulled} chunks`);
});

test("a site that never answers is skipped after the time limit, and the other sites still load", { timeout: 5000 }, async () => {
  const { impl: base } = fakeFetch({
    "https://hub.example/directory.json": directory([{ url: "https://slow.example/" }, { url: "https://a.example/" }]),
    "https://a.example/services.json": pantry,
  });
  /** @type {typeof fetch} */
  const impl = (input, init) => String(input).startsWith("https://slow.example/")
    ? new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))
    : base(input, init);
  const out = await loadDirectory("https://hub.example/directory.json", impl, { timeoutMs: 50 });
  assert.deepEqual(out.sites.map((s) => s.facts.org.id), ["linden-street-pantry"]);
  assert.deepEqual(out.skipped, [{ url: "https://slow.example/", reason: "services.json could not be read: not received in full within 0.05 seconds" }]);
});

test("rejects a malformed directory", async () => {
  for (const body of ["[]", JSON.stringify({ version: 2, sites: [] }), JSON.stringify({ version: 1, name: "x", timezone: "Nowhere/Land", sites: [] })]) {
    const { impl } = fakeFetch({ "https://hub.example/directory.json": body });
    await assert.rejects(loadDirectory("https://hub.example/directory.json", impl));
  }
});

test("over real HTTP, a site that sends its headers and stalls, one that drips, and one that never stops are each skipped", { timeout: 10000 }, async () => {
  const server = createServer((req, res) => {
    const base = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
    if (req.url === "/directory.json") {
      res.end(directory(["stall", "drip", "flood", "ok"].map((name) => ({ url: `${base}/${name}/` }))));
    } else if (req.url === "/stall/services.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.write("{");
    } else if (req.url === "/drip/services.json") {
      res.writeHead(200);
      const timer = setInterval(() => res.write(" "), 20);
      res.on("close", () => clearInterval(timer));
    } else if (req.url === "/flood/services.json") {
      res.writeHead(200);
      const chunk = Buffer.alloc(64 * 1024, 32);
      const pump = () => { while (res.write(chunk)); };
      res.on("drain", pump);
      pump();
    } else if (req.url === "/ok/services.json") res.end(pantry);
    else res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  try {
    const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
    const out = await loadDirectory(`http://127.0.0.1:${port}/directory.json`, fetch, { timeoutMs: 1000 });
    assert.deepEqual(out.sites.map((s) => s.facts.org.id), ["linden-street-pantry"]);
    assert.deepEqual(out.skipped.map((s) => [new URL(s.url).pathname, s.reason]), [
      ["/stall/", "services.json could not be read: not received in full within 1 seconds"],
      ["/drip/", "services.json could not be read: not received in full within 1 seconds"],
      ["/flood/", `services.json could not be read: larger than ${MAX_BYTES} bytes`],
    ]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("a refused services.json (an HTTP error, or a Content-Length over the limit) has its transfer aborted, and keeps its own reason", async () => {
  /** @type {Record<string, AbortSignal | undefined>} */
  const signals = {};
  /** @type {typeof fetch} */
  const impl = async (input, init) => {
    const url = String(input);
    signals[url] = init?.signal ?? undefined;
    if (url.endsWith("directory.json")) return new Response(directory([{ url: "https://down.example/" }, { url: "https://huge.example/" }]));
    // A body that never ends, as a server still sending would give.
    const body = new ReadableStream({ pull: () => new Promise(() => {}) });
    if (url.startsWith("https://down.example/")) return new Response(body, { status: 500 });
    return new Response(body, { headers: { "content-length": String(MAX_BYTES + 1) } });
  };
  const out = await loadDirectory("https://hub.example/directory.json", impl);
  assert.deepEqual(out.skipped, [
    { url: "https://down.example/", reason: "services.json could not be read: HTTP 500" },
    { url: "https://huge.example/", reason: `services.json could not be read: larger than ${MAX_BYTES} bytes` },
  ]);
  assert.equal(signals["https://down.example/services.json"]?.aborted, true, "the HTTP 500 transfer is aborted");
  assert.equal(signals["https://huge.example/services.json"]?.aborted, true, "the oversized transfer is aborted");
  assert.equal(signals["https://hub.example/directory.json"]?.aborted, false, "a file read in full is not aborted");
});
