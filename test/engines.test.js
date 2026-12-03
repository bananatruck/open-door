import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT } from "../scripts/runtime-files.mjs";

/** @param {string} v @returns {number[]} */
const parts = (v) => v.replace(/^v/, "").split(".").map(Number).concat([0, 0, 0]).slice(0, 3);
/** @param {number[]} a @param {number[]} b */
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * Whether a version satisfies an npm engines range made of `||` alternatives, each a space-separated list of
 * `>=`, `>`, `<=`, `<`, `^`, `~` or exact comparators: the forms the installed packages use.
 * @param {string} version
 * @param {string} range
 */
function satisfies(version, range) {
  const v = parts(version);
  return range.split("||").some((alt) => alt.trim().split(/\s+/).every((c) => {
    const m = /^(>=|<=|>|<|\^|~)?(\d+(?:\.\d+){0,2})$/.exec(c);
    if (!m) throw new Error(`unsupported comparator ${c} in ${range}`);
    const [op = "", raw] = [m[1], m[2]];
    const b = parts(raw);
    const d = cmp(v, b);
    if (op === ">=") return d >= 0;
    if (op === ">") return d > 0;
    if (op === "<=") return d <= 0;
    if (op === "<") return d < 0;
    if (op === "^") return d >= 0 && (b[0] > 0 ? v[0] === b[0] : v[1] === b[1]);
    if (op === "~") return d >= 0 && v[0] === b[0] && v[1] === b[1];
    return raw.split(".").length === 3 ? d === 0 : raw.split(".").every((n, i) => Number(n) === v[i]);
  }));
}

test("the engines range checker reads the forms the packages use", () => {
  assert.equal(satisfies("22.12.0", "^20.19.0 || ^22.13.0 || >=24"), false);
  assert.equal(satisfies("22.13.0", "^20.19.0 || ^22.13.0 || >=24"), true);
  assert.equal(satisfies("23.0.0", "^20.19.0 || ^22.13.0 || >=24"), false);
  assert.equal(satisfies("26.1.0", "^20.19.0 || ^22.13.0 || >=24"), true);
  assert.equal(satisfies("22.0.0", ">=22"), true);
});

test("every Node version the project admits is admitted by every installed development dependency", async () => {
  const pkg = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8"));
  const own = pkg.engines.node;
  // Every minor release line from Node 18 to 30, at its first and a late patch.
  const versions = [];
  for (let major = 18; major <= 30; major++) for (let minor = 0; minor <= 30; minor++) versions.push(`${major}.${minor}.0`, `${major}.${minor}.99`);
  const admitted = versions.filter((v) => satisfies(v, own));
  assert.ok(admitted.length > 0, `package.json engines.node ${own} admits some version`);
  assert.ok(satisfies(process.version, own), `the Node running the tests (${process.version}) is in the project's range ${own}`);
  for (const name of Object.keys(pkg.devDependencies)) {
    const dep = JSON.parse(await readFile(join(ROOT, "node_modules", name, "package.json"), "utf8"));
    const range = dep.engines?.node;
    if (!range) continue;
    const refused = admitted.filter((v) => !satisfies(v, range));
    assert.deepEqual(refused.slice(0, 5), [], `${name} needs Node ${range}, but package.json admits ${own}`);
  }
});
