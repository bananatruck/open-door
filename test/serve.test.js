import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "../scripts/serve.mjs";
import { ROOT } from "../scripts/runtime-files.mjs";

/**
 * GET a raw path, sent exactly as written.
 * @param {number} port
 * @param {string} path
 * @returns {Promise<number | undefined>} the status code
 */
function get(port, path) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end();
  });
}

test("the local server answers 400 to a malformed address and keeps serving", async () => {
  const root = await mkdtemp(join(tmpdir(), "open-door-serve-"));
  await writeFile(join(root, "index.html"), "<p>ok</p>");
  const server = /** @type {import("node:http").Server} */ (await serve(root, "/open-door/", 0));
  try {
    const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
    assert.equal(await get(port, "/open-door/%"), 400);
    assert.equal(await get(port, "/open-door/"), 200);
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("the serve script starts the server from a checkout whose path has a space", { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "open door "));
  try {
    await mkdir(join(root, "scripts"));
    await mkdir(join(root, "dist"));
    for (const file of ["serve.mjs", "runtime-files.mjs"]) await copyFile(join(ROOT, "scripts", file), join(root, "scripts", file));
    const child = spawn(process.execPath, [join(root, "scripts", "serve.mjs"), "0"], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    const code = await new Promise((resolve) => {
      child.stdout.on("data", () => { if (output.includes("Help desk:")) child.kill(); });
      child.on("exit", (c) => resolve(c));
    });
    assert.match(output, /Help desk: http:\/\/127\.0\.0\.1:/, `the server did not start (exit ${code})`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
