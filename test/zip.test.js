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

test("the same files and date give the same bytes, each entry marked as a Unix file", () => {
  const date = new Date("2026-12-01T12:00:00Z");
  const files = [{ name: "a.txt", data: "hello" }];
  const zip = makeZip(files, date);
  assert.deepEqual(zip, makeZip(files, date));
  // Marked as made on Unix, so unzip does not re-encode the UTF-8 names as an MS-DOS code page.
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const central = 30 + "a.txt".length + "hello".length;
  assert.equal(view.getUint32(central, true), 0x02014b50);
  assert.equal(view.getUint16(central + 4, true) >> 8, 3, "version made by: Unix");
  assert.equal(view.getUint32(central + 38, true) >>> 16, 0o100644, "external attributes: regular file, rw-r--r--");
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
    // A UTF-8 locale is what most Linux desktops run; Debian's unzip there re-encodes names from
    // archives marked as made on MS-DOS, so "café.txt" would come out as mojibake.
    const env = { ...process.env, LC_ALL: "C.UTF-8", LANG: "C.UTF-8" };
    execFileSync("unzip", ["-tq", join(dir, "site.zip")], { env });
    execFileSync("unzip", ["-q", join(dir, "site.zip"), "-d", join(dir, "out")], { env });
    assert.equal(await readFile(join(dir, "out/index.html"), "utf8"), "<p>Hola, señora</p>");
    assert.equal(await readFile(join(dir, "out/runtime/generated/x.js"), "utf8"), "export {};\n");
    assert.equal(await readFile(join(dir, "out/café.txt"), "utf8"), "ok");
    assert.deepEqual(new Uint8Array(await readFile(join(dir, "out/bin.dat"))), binary);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an independent reader finds every name, size and CRC as written, including an empty file and non-ASCII names", { skip: !hasPython() && "python3 is not installed" }, () => {
  const files = [
    { name: "empty.txt", data: "" },
    { name: "niños/señal.json", data: "{\"ok\": true}\n" },
    { name: "中文.txt", data: "食物" },
  ];
  const zip = makeZip(files, new Date("2026-12-01T12:00:00Z"));
  // Python's zipfile reads the central directory and testzip() checks every entry's CRC-32 against its data.
  const script = "import io, json, sys, zipfile\nz = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))\nprint(json.dumps({'bad': z.testzip(), 'entries': [[i.filename, i.file_size, i.compress_size, i.CRC, i.flag_bits] for i in z.infolist()]}))";
  const out = JSON.parse(execFileSync("python3", ["-I", "-c", script], { input: zip, encoding: "utf8" }));
  assert.equal(out.bad, null, "every CRC matches its data");
  const encoder = new TextEncoder();
  assert.deepEqual(out.entries, files.map((f) => {
    const data = encoder.encode(f.data);
    return [f.name, data.length, data.length, crc32(data), 0x0800];
  }));
});

function hasPython() {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function hasUnzip() {
  try {
    execFileSync("unzip", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
