import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { decideMod } from "./license.ts";
import { readMrpack } from "./mrpack.ts";
import { extraToRecord, invalidExtra, loadExtras, mergeExtras, type ExtraMod } from "./extras.ts";
import { fingerprints, runPipeline } from "./run.ts";
import { loadExport } from "./scan.ts";
import type { ScanResult, SiteConfig } from "./types.ts";
import type { ZipManifest } from "./zipmanifest.ts";

const exportDir = new URL("../fixtures/export/", import.meta.url).pathname;
const now = new Date("2026-12-12T09:00:00.000Z");

function config(): SiteConfig {
  return {
    packName: "Custom Modpack",
    summary: "A friends' server.",
    serverHost: "cosmos.dathost.net",
    serverPort: 17094,
    voiceChatPort: 17096,
    voiceChatMod: "Simple Voice Chat",
    javaVersion: "21",
    theme: "classic",
    adminPath: "orbit-ledger-4c8e",
    githubRepo: "KFC4190/modpack",
    siteUrl: "https://kfc4190.github.io",
    basePath: "/modpack/",
    packAssetName: "Modpack.mrpack",
    source: { mode: "export", exportDir: "fixtures/export", localPath: "" },
    manualModLinks: { shooting_star_demo_multi: "", rimulib_multi: "" },
    licenseAllowlist: [],
    excludeMods: [],
    clientMods: [],
    configInclude: ["config/**"],
    configExclude: ["**/*server*.toml", "**/*.log"],
  };
}

function extra(slug: string, over: Partial<ExtraMod> = {}): ExtraMod {
  const hex = (n: number, c: string) => c.repeat(n);
  return {
    slug,
    name: slug + " name",
    projectId: "P" + slug,
    versionId: "V" + slug,
    versionNumber: "1.0.0",
    fileName: slug + "-1.0.0.jar",
    url: "https://cdn.modrinth.com/data/P" + slug + "/versions/V" + slug + "/" + slug + "-1.0.0.jar",
    sha1: hex(40, slug.length % 2 ? "a" : "b"),
    sha512: hex(128, slug.length % 2 ? "c" : "d"),
    size: 12345,
    env: { client: "required", server: "unsupported" },
    ...over,
  };
}

const zoom = () => extra("zoomify");
const minimap = () => extra("xaeros-minimap", { sha1: "e".repeat(40), sha512: "f".repeat(128) });

function print(scan: ScanResult, extras: ExtraMod[], cfg = config()) {
  const mods = mergeExtras(scan.mods, extras).mods;
  return fingerprints({ scan: { ...scan, mods }, decisions: mods.map((mod) => decideMod(mod, cfg)), config: cfg, wikiHash: "none" }).pack;
}

function outDirs(prefix: string) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  return { root, out: { dataDir: join(root, "data"), publicDir: join(root, "public"), releaseDir: join(root, "release") } };
}

describe("admin client-side extras", () => {
  it("validates entries and keeps only cdn.modrinth.com files", () => {
    assert.equal(invalidExtra(zoom()), null);
    assert.match(String(invalidExtra({ ...zoom(), url: "https://example.com/x.jar" })), /cdn\.modrinth\.com/);
    assert.match(String(invalidExtra({ ...zoom(), sha512: "x" })), /sha512/);
    assert.match(String(invalidExtra({ ...zoom(), fileName: "../evil.jar" })), /fileName/);
    assert.match(String(invalidExtra({ ...zoom(), env: { client: "unsupported", server: "required" } })), /client/);
  });

  it("maps an extra to a client-only cdn mod with the right env flags", () => {
    const record = extraToRecord(zoom());
    assert.equal(record.origin, "admin");
    assert.equal(record.clientSide, "required");
    assert.equal(record.serverSide, "unsupported");
    assert.equal(decideMod(record, config()).action, "cdn");
  });

  it("dedupes against the server and keeps the server version", () => {
    const scan = loadExport(exportDir);
    const server = scan.mods.find((mod) => mod.modrinth?.slug)!;
    assert.ok(server, "fixture has a Modrinth mod");
    const clash = extra(server.modrinth!.slug, { versionNumber: "9.9.9" });
    const merged = mergeExtras(scan.mods, [clash, zoom(), zoom()]);
    assert.deepEqual(merged.duplicates, [server.modrinth!.slug, "zoomify"]);
    assert.equal(merged.added.length, 1);
    assert.equal(merged.mods.length, scan.mods.length + 1);
    const kept = merged.mods.filter((mod) => mod.modrinth?.slug === server.modrinth!.slug);
    assert.equal(kept.length, 1);
    assert.equal(kept[0]!.origin, undefined);
    assert.equal(kept[0]!.version, server.version);
  });

  it("the fingerprint changes only when the extras change", () => {
    const scan = loadExport(exportDir);
    const none = print(scan, []);
    const one = print(scan, [zoom()]);
    assert.notEqual(one, none);
    assert.equal(print(scan, [zoom()]), one, "same extras, same fingerprint");
    assert.equal(print(scan, [{ ...zoom(), name: "renamed", addedAt: "2027-01-01T00:00:00Z", pinned: true }]), one, "display fields do not count");
    assert.notEqual(print(scan, [zoom(), minimap()]), one);
    assert.equal(print(scan, [minimap(), zoom()]), print(scan, [zoom(), minimap()]), "order does not matter");
    assert.notEqual(print(scan, [{ ...zoom(), versionId: "V2", sha512: "9".repeat(128) }]), one, "new version counts");
    assert.notEqual(print(scan, [{ ...zoom(), env: { client: "optional", server: "unsupported" } }]), one, "env counts");
    // A server-side duplicate is ignored, so it does not change the fingerprint either.
    const server = scan.mods.find((mod) => mod.modrinth?.slug)!;
    assert.equal(print(scan, [extra(server.modrinth!.slug)]), none);
  });

  it("merges extras into the mrpack (env set) and the zip manifest, and survives rebuilds without touching the admin file", async () => {
    const { root, out } = outDirs("modpack-extras-");
    try {
      const adminPath = join(root, "admin", "extra-mods.json");
      mkdirSync(join(root, "admin"), { recursive: true });
      const fileText = JSON.stringify({ formatVersion: 1, mods: [zoom(), { slug: "bad" }] }, null, 2) + "\n";
      writeFileSync(adminPath, fileText);
      const loaded = loadExtras(adminPath);
      assert.equal(loaded.mods.length, 1);
      assert.equal(loaded.warnings.length, 1);

      const first = await runPipeline({ config: config(), scan: loadExport(exportDir), extras: loaded.mods, exportDir, out, now, phase: "all", sourceKind: "export" });
      assert.equal(first.packChanged, true);
      const { index } = readMrpack(readFileSync(join(out.releaseDir, "Modpack.mrpack")));
      assert.equal(index.name, "Custom Modpack");
      const file = index.files.find((f) => f.path === "mods/zoomify-1.0.0.jar");
      assert.ok(file, "extra is in the mrpack");
      assert.deepEqual(file!.env, { client: "required", server: "unsupported" });
      assert.deepEqual(file!.downloads, [zoom().url]);
      assert.equal(file!.hashes.sha512, zoom().sha512);
      const zip = JSON.parse(readFileSync(join(out.dataDir, "zip-manifest.json"), "utf8")) as ZipManifest;
      assert.equal(zip.zipName, "Custom-Modpack-mods-" + first.version + ".zip");
      assert.equal(zip.extras, 1);
      assert.ok(zip.files.some((f) => f.name === "zoomify-1.0.0.jar" && f.extra === true && f.url === zoom().url));
      const mods = JSON.parse(readFileSync(join(out.dataDir, "mods.json"), "utf8")) as { mods: Array<{ id: string; extra: boolean; inPack: boolean }> };
      assert.deepEqual(mods.mods.filter((m) => m.extra).map((m) => [m.id, m.inPack]), [["zoomify", true]]);
      const wiki = JSON.parse(readFileSync(join(out.dataDir, "wiki.json"), "utf8")) as { entries: Array<{ modId?: string }> };
      assert.equal(wiki.entries.some((e) => e.modId === "zoomify"), false, "extras add no wiki content");

      // Next scheduled runs: same server, same file. No release, extras still in, admin file untouched.
      for (let i = 0; i < 2; i++) {
        const detect = await runPipeline({ config: config(), scan: loadExport(exportDir), extras: loadExtras(adminPath).mods, exportDir, out, now, phase: "detect", sourceKind: "export" });
        assert.equal(detect.changed, false);
        const build = await runPipeline({ config: config(), scan: loadExport(exportDir), extras: loadExtras(adminPath).mods, exportDir, out, now, phase: "build", sourceKind: "export" });
        assert.equal(build.packChanged, false);
      }
      assert.equal(readFileSync(adminPath, "utf8"), fileText);
      assert.ok(readMrpack(readFileSync(join(out.releaseDir, "Modpack.mrpack"))).index.files.some((f) => f.path === "mods/zoomify-1.0.0.jar"));

      // Adding one more extra is exactly one pack change.
      const more = [zoom(), minimap()];
      const detect = await runPipeline({ config: config(), scan: loadExport(exportDir), extras: more, exportDir, out, now, phase: "detect", sourceKind: "export" });
      assert.equal(detect.packChanged, true);
      const build = await runPipeline({ config: config(), scan: loadExport(exportDir), extras: more, exportDir, out, now, phase: "build", sourceKind: "export" });
      assert.equal(build.packChanged, true);
      assert.notEqual(build.version, first.version);
      const after = await runPipeline({ config: config(), scan: loadExport(exportDir), extras: more, exportDir, out, now, phase: "detect", sourceKind: "export" });
      assert.equal(after.changed, false);
      const notes = readFileSync(join(out.releaseDir, "release-notes.md"), "utf8");
      assert.match(notes, /^## Custom Modpack /m);
      assert.match(notes, /Client-only extras/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("a missing admin file means no extras", () => {
    assert.deepEqual(loadExtras(join(tmpdir(), "does-not-exist-" + Date.now(), "extra-mods.json")), { mods: [], warnings: [] });
    assert.equal(existsSync(join(tmpdir(), "nope")), existsSync(join(tmpdir(), "nope")));
  });
});
