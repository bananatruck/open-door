import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, makeZip } from "../src/zip.js";

test("crc32 matches the standard check value", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(crc32(new Uint8Array()), 0);
});

test("the same files and date give the same bytes", () => {
  const date = new Date("2026-12-01T12:00:00Z");
  const files = [{ name: "a.txt", data: "hello" }];
  assert.deepEqual(makeZip(files, date), makeZip(files, date));
});

test("refuses unsafe or duplicate names", () => {
  for (const name of ["/abs", "../up", "a/../b", "a\\b", ""]) assert.throws(() => makeZip([{ name, data: "x" }]), /Unsafe/, name);
  assert.throws(() => makeZip([{ name: "a", data: "x" }, { name: "a", data: "y" }]), /Duplicate/);
});

test("the system unzip reads every file back unchanged, including UTF-8 names and folders", { skip: !hasUnzip() && "unzip is not installed" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "open-door-zip-"));
  try {
    const binary = new Uint8Array(1000).map((_, i) => (i * 7) % 256);
    const zip = makeZip([
      { name: "index.html", data: "<p>Hola, señora</p>" },
      { name: "runtime/generated/x.js", data: "export {};\n" },
      { name: "café.txt", data: "ok" },
      { name: "bin.dat", data: binary },
    ], new Date("2026-12-01T12:00:00Z"));
    await writeFile(join(dir, "site.zip"), zip);
    execFileSync("unzip", ["-tq", join(dir, "site.zip")]);
    execFileSync("unzip", ["-q", join(dir, "site.zip"), "-d", join(dir, "out")]);
    assert.equal(await readFile(join(dir, "out/index.html"), "utf8"), "<p>Hola, señora</p>");
    assert.equal(await readFile(join(dir, "out/runtime/generated/x.js"), "utf8"), "export {};\n");
    assert.equal(await readFile(join(dir, "out/café.txt"), "utf8"), "ok");
    assert.deepEqual(new Uint8Array(await readFile(join(dir, "out/bin.dat"))), binary);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function hasUnzip() {
  try {
    execFileSync("unzip", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
