#!/usr/bin/env node
// Fetches the pinned upstream commit into a fresh temporary directory and compares its runtime
// folder with site/runtime byte for byte. Needs git and network access; exits 1 on any difference.
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, RUNTIME_DIR, hashRuntime } from "./runtime-files.mjs";

const lock = JSON.parse(await readFile(join(ROOT, "runtime.lock.json"), "utf8"));
const dir = await mkdtemp(join(tmpdir(), "open-door-upstream-"));
try {
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
  git("init", "-q");
  git("remote", "add", "origin", lock.upstream);
  git("fetch", "-q", "--depth", "1", "origin", lock.commit);
  git("checkout", "-q", "FETCH_HEAD");
  const upstream = await hashRuntime(join(dir, lock.path));
  const local = await hashRuntime(RUNTIME_DIR);
  const names = [...new Set([...Object.keys(upstream), ...Object.keys(local)])].sort();
  const diffs = names.filter((name) => upstream[name] !== local[name]);
  for (const name of diffs) console.log(`differs: ${name}`);
  console.log(diffs.length ? `${diffs.length} file(s) differ from ${lock.commit}` : `site/runtime is identical to ${lock.path} at ${lock.commit} (${names.length} files)`);
  process.exitCode = diffs.length ? 1 : 0;
} finally {
  await rm(dir, { recursive: true, force: true });
}
