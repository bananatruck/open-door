import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { ROOT, TREES, hashTree, readLock } from "../scripts/runtime-files.mjs";

test("every vendored upstream file matches runtime.lock.json", async () => {
  const lock = await readLock();
  assert.deepEqual(lock.trees.map((t) => t.local), TREES.map((t) => t.local));
  for (const tree of lock.trees) {
    assert.deepEqual(await hashTree(join(ROOT, tree.local), tree.exclude), tree.files, `${tree.local} changed`);
  }
});

test("the lock names the upstream commit and licence, and the runtime's licence file is vendored", async () => {
  const lock = await readLock();
  assert.match(lock.commit, /^[0-9a-f]{40}$/);
  assert.equal(lock.license, "Apache-2.0");
  assert.ok(lock.trees[0].files["LICENSE.txt"]);
});
