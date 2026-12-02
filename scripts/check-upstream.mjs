#!/usr/bin/env node
// Fetches the pinned upstream commit into a fresh temporary directory and compares every vendored
// tree with it byte for byte. Needs git and network access; exits 1 on any difference.
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, hashTree, readLock } from "./runtime-files.mjs";

const lock = await readLock();
const dir = await mkdtemp(join(tmpdir(), "open-door-upstream-"));
let differences = 0;
try {
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
  git("init", "-q");
  git("remote", "add", "origin", lock.upstream);
  git("fetch", "-q", "--depth", "1", "origin", lock.commit);
  git("checkout", "-q", "FETCH_HEAD");
  for (const tree of lock.trees) {
    const upstream = await hashTree(join(dir, tree.upstream), tree.exclude);
    const local = await hashTree(join(ROOT, tree.local), tree.exclude);
    const names = [...new Set([...Object.keys(upstream), ...Object.keys(local)])].sort();
    const diffs = names.filter((name) => upstream[name] !== local[name]);
    for (const name of diffs) console.log(`differs: ${tree.local}/${name}`);
    console.log(`${tree.local}: ${diffs.length ? `${diffs.length} of ${names.length} files differ` : `identical to ${tree.upstream} (${names.length} files)`} at ${lock.commit}`);
    differences += diffs.length;
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
process.exitCode = differences ? 1 : 0;
