#!/usr/bin/env node
// Writes runtime.lock.json: the SHA-256 of every vendored upstream file.
// Run it only after replacing the vendored files with a new upstream commit, and update "commit" by hand.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LOCK_PATH, ROOT, TREES, hashTree } from "./runtime-files.mjs";

const previous = JSON.parse(await readFile(LOCK_PATH, "utf8").catch(() => "{}"));
const trees = [];
for (const tree of TREES) trees.push({ ...tree, files: await hashTree(join(ROOT, tree.local), tree.exclude) });
const lock = {
  upstream: "https://github.com/cognizant-ai-labs/agentic-web",
  commit: previous.commit ?? "a39df2b7376ccf4a0dbe1c7dc411d04189838979",
  license: "Apache-2.0",
  trees,
};
await writeFile(LOCK_PATH, JSON.stringify(lock, null, 2) + "\n");
console.log(`Wrote ${trees.map((t) => `${Object.keys(t.files).length} hashes for ${t.local}`).join(", ")}`);
