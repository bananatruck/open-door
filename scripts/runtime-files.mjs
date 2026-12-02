// Lists and hashes the vendored runtime's files, for the drift check and the kit's download.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const RUNTIME_DIR = join(ROOT, "site", "runtime");

/**
 * Every regular file under dir, as sorted forward-slash paths relative to dir.
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
export async function listFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join("/"))
    .sort();
}

/**
 * SHA-256 hex digest of every file under dir, keyed by relative path.
 * @param {string} dir
 * @returns {Promise<Record<string, string>>}
 */
export async function hashRuntime(dir) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const file of await listFiles(dir)) {
    out[file] = createHash("sha256").update(await readFile(join(dir, file))).digest("hex");
  }
  return out;
}
