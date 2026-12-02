#!/usr/bin/env node
// Writes runtime.lock.json: the SHA-256 of every file in the vendored runtime.
// Run it only after replacing the runtime with a new upstream commit, and update "commit" by hand.
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, RUNTIME_DIR, hashRuntime } from "./runtime-files.mjs";

const lockPath = join(ROOT, "runtime.lock.json");
const previous = JSON.parse(await readFile(lockPath, "utf8").catch(() => "{}"));
const lock = {
  upstream: "https://github.com/cognizant-ai-labs/agentic-web",
  path: "skills/agentify-website/runtime",
  commit: previous.commit ?? "a39df2b7376ccf4a0dbe1c7dc411d04189838979",
  license: "Apache-2.0",
  files: await hashRuntime(RUNTIME_DIR),
};
await writeFile(lockPath, JSON.stringify(lock, null, 2) + "\n");
console.log(`Wrote ${Object.keys(lock.files).length} hashes to ${lockPath}`);
