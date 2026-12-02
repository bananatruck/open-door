import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "../scripts/runtime-files.mjs";

test("the build writes the hub, the kit and three organization sites, and the upstream builder finds nothing to change", async () => {
  const out = await mkdtemp(join(tmpdir(), "open-door-build-"));
  try {
    const log = execFileSync(process.execPath, [join(ROOT, "scripts/build.mjs")], {
      env: { ...process.env, OUT_DIR: out, SITE_URL: "https://hub.example/desk/", ORGS_URL: "https://orgs.example/" },
      encoding: "utf8",
    });
    assert.equal(log.match(/OK: these files are up to date:/g)?.length, 4, "the upstream check passed for the hub and each organization");
    assert.doesNotMatch(log, /ERROR/);
    const manifest = JSON.parse(await readFile(join(out, "agent-manifest.json"), "utf8"));
    assert.deepEqual(manifest.allowed_peers, ["https://orgs.example"]);
    const network = JSON.parse(await readFile(join(out, "help_desk.network.json"), "utf8"));
    assert.deepEqual(network.tools[0].tools, [
      "https://orgs.example/linden-street-pantry/linden_street_pantry",
      "https://orgs.example/eastgate-free-clinic/eastgate_free_clinic",
      "https://orgs.example/riverside-commons/riverside_commons",
    ]);
    const directory = JSON.parse(await readFile(join(out, "directory.json"), "utf8"));
    assert.deepEqual(directory.sites.map((/** @type {{ url: string }} */ s) => s.url), [
      "https://orgs.example/linden-street-pantry/", "https://orgs.example/eastgate-free-clinic/", "https://orgs.example/riverside-commons/",
    ]);
    for (const path of ["index.html", "runtime/index.js", "kit/index.html", "kit/template.json", "orgs/riverside-commons/runtime/index.js", "orgs/riverside-commons/services.json", "src/search.js"]) {
      assert.ok((await stat(join(out, path))).isFile(), path);
    }
    const kit = JSON.parse(await readFile(join(out, "kit/template.json"), "utf8"));
    assert.ok(kit.runtimeFiles.includes("LICENSE.txt"), "the kit's download carries the runtime's licence");
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("the build refuses a base URL that does not end in a slash", () => {
  assert.throws(() => execFileSync(process.execPath, [join(ROOT, "scripts/build.mjs")], {
    env: { ...process.env, OUT_DIR: join(tmpdir(), "open-door-never"), SITE_URL: "https://hub.example/desk" }, stdio: "pipe",
  }), /must end with/);
});
