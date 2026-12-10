#!/usr/bin/env node
// Serves dist/ on 127.0.0.1 for local use and the browser check. With a second port it serves
// dist/orgs/ there too, so the organizations are separate origins from the help desk.
//
// node scripts/serve.mjs [port=4173] [orgsPort]
// Build first with matching URLs, for example:
//   SITE_URL=http://127.0.0.1:4173/open-door/ ORGS_URL=http://127.0.0.1:4174/ npm run build
// The help desk is served under /open-door/, the base path it has on GitHub Pages.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./runtime-files.mjs";

const TYPES = /** @type {Record<string, string>} */ ({
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".hocon": "text/plain; charset=utf-8", ".png": "image/png", ".woff2": "font/woff2",
});

/**
 * @param {string} root directory to serve
 * @param {string} prefix URL path prefix, starting and ending with "/"
 * @param {number} port
 */
export function serve(root, prefix, port) {
  const server = createServer(async (req, res) => {
    let path;
    try {
      path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    } catch {
      res.writeHead(400).end("bad request");
      return;
    }
    if (!path.startsWith(prefix)) {
      res.writeHead(404).end("not found");
      return;
    }
    let file = normalize(join(root, path.slice(prefix.length)));
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end("forbidden");
      return;
    }
    try {
      if ((await stat(file)).isDirectory()) file = join(file, "index.html");
      const body = await readFile(file);
      // Open CORS, as GitHub Pages sends, so other origins can read the published files.
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "access-control-allow-origin": "*", "cache-control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404, { "access-control-allow-origin": "*" }).end("not found");
    }
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

// Compared as file URLs, so a path with a space (%20 in the URL) or a Windows path still matches.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] ?? 4173);
  const orgsPort = process.argv[3] ? Number(process.argv[3]) : null;
  const dist = join(ROOT, "dist");
  await serve(dist, "/open-door/", port);
  console.log(`Help desk: http://127.0.0.1:${port}/open-door/`);
  if (orgsPort) {
    await serve(join(dist, "orgs"), "/", orgsPort);
    console.log(`Organizations: http://127.0.0.1:${orgsPort}/`);
  }
}
