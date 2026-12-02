// Lists and hashes the vendored upstream files, for the drift check, the build and the kit's download.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const RUNTIME_DIR = join(ROOT, "site", "runtime");
export const LOCK_PATH = join(ROOT, "runtime.lock.json");

/**
 * The vendored trees: where each lives here, where it comes from upstream, and what to skip.
 * The upstream skill folder holds the runtime too; here that runtime is site/runtime, reached by a symlink.
 */
export const TREES = [
  { local: "site/runtime", upstream: "skills/agentify-website/runtime", exclude: [] },
  { local: "upstream/agentify-website", upstream: "skills/agentify-website", exclude: ["runtime"] },
];

/**
 * Every regular file under dir, as sorted forward-slash paths relative to dir.
 * Symlinks are skipped, and so is every path under a top-level name in exclude.
 * @param {string} dir
 * @param {string[]} [exclude]
 * @returns {Promise<string[]>}
 */
export async function listFiles(dir, exclude = []) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join("/"))
    .filter((file) => !exclude.includes(file.split("/")[0]))
    .sort();
}

/**
 * SHA-256 hex digest of every file under dir, keyed by relative path.
 * @param {string} dir
 * @param {string[]} [exclude]
 * @returns {Promise<Record<string, string>>}
 */
export async function hashTree(dir, exclude = []) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const file of await listFiles(dir, exclude)) {
    out[file] = createHash("sha256").update(await readFile(join(dir, file))).digest("hex");
  }
  return out;
}

/**
 * @typedef {{ local: string, upstream: string, exclude: string[], files: Record<string, string> }} LockedTree
 * @typedef {{ upstream: string, commit: string, license: string, trees: LockedTree[] }} Lock
 */

/** @returns {Promise<Lock>} */
export async function readLock() {
  return JSON.parse(await readFile(LOCK_PATH, "utf8"));
}
