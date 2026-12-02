import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "../scripts/serve.mjs";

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
