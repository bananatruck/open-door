import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, RUNTIME_DIR, hashRuntime } from "../scripts/runtime-files.mjs";

test("the vendored runtime matches runtime.lock.json file for file", async () => {
  const lock = JSON.parse(await readFile(join(ROOT, "runtime.lock.json"), "utf8"));
  assert.deepEqual(await hashRuntime(RUNTIME_DIR), lock.files);
});

test("the lock names the upstream commit and licence", async () => {
  const lock = JSON.parse(await readFile(join(ROOT, "runtime.lock.json"), "utf8"));
  assert.match(lock.commit, /^[0-9a-f]{40}$/);
  assert.equal(lock.license, "Apache-2.0");
  assert.ok(lock.files["LICENSE.txt"], "the runtime's licence file is vendored with it");
});
