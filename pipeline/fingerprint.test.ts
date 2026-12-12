import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { decideMod } from "./license.ts";
import { makeJar } from "./jar.ts";
import { FixtureModrinth } from "./modrinth.ts";
import { fingerprints, runPipeline, type StatusFile } from "./run.ts";
import { loadExport, scanRemote, type ReadOnlyFiles } from "./scan.ts";
import type { ScanResult, SiteConfig } from "./types.ts";

const exportDir = new URL("../fixtures/export/", import.meta.url).pathname;
const now = new Date("2026-12-12T08:00:00.000Z");

function config(): SiteConfig {
  return {
    packName: "Modpack",
    summary: "A friends' Fabric server.",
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

function print(scan: ScanResult, cfg = config()) {
  const decisions = scan.mods.map((mod) => decideMod(mod, cfg));
  return fingerprints({ scan, decisions, config: cfg, wikiHash: "none" }).pack;
}

/** The same server seen again: other order, other temp config files, new download URLs, new display names. */
function sameServerSeenAgain(scan: ScanResult): ScanResult {
  return {
    ...scan,
    mods: [...scan.mods].reverse().map((mod) => ({
      ...mod,
      name: mod.name + " (renamed upstream)",
      description: "changed text",
      categories: [...mod.categories].reverse(),
      modrinth: mod.modrinth ? { ...mod.modrinth, downloadUrl: mod.modrinth.downloadUrl + "?token=" + Math.random() } : null,
    })),
    configs: [
      { path: "config/spark/tmp-client/profile.jfr.tmp", bytes: Buffer.from("x"), size: 1, sha1: "a", sha512: "b" },
      { path: "config/rewritten-by-server.toml", bytes: Buffer.from(String(Math.random())), size: 3, sha1: "c", sha512: String(Math.random()) },
    ],
  };
}

describe("pack fingerprint", () => {
  it("is identical for identical runs, however the server rewrites configs or the API reorders mods", () => {
    const scan = loadExport(exportDir);
    const first = print(scan);
    for (let i = 0; i < 5; i++) assert.equal(print(sameServerSeenAgain(scan)), first);
    assert.equal(print(scan), first);
  });

  it("changes when a mod version, a mod hash, the loader or the mod set changes", () => {
    const scan = loadExport(exportDir);
    const base = print(scan);
    const target = scan.mods.findIndex((mod) => decideMod(mod, config()).action === "cdn");
    assert.ok(target >= 0);
    const edit = (change: (mod: ScanResult["mods"][number]) => void) => {
      const copy = { ...scan, mods: scan.mods.map((mod) => ({ ...mod })) };
      change(copy.mods[target]!);
      return print(copy);
    };
    assert.notEqual(edit((mod) => (mod.version = mod.version + ".1")), base);
    assert.notEqual(edit((mod) => (mod.sha512 = "f".repeat(128))), base);
    assert.notEqual(print({ ...scan, loaderVersion: scan.loaderVersion + "1" }), base);
    assert.notEqual(print({ ...scan, minecraft: "1.99" }), base);
    assert.notEqual(print({ ...scan, mods: scan.mods.slice(1) }), base);
  });
});

describe("detect does nothing when nothing changed", () => {
  it("builds once, then repeated detect and build runs find no change and write no banner", async () => {
    const root = mkdtempSync(join(tmpdir(), "modpack-stable-"));
    const out = { dataDir: join(root, "data"), publicDir: join(root, "public"), releaseDir: join(root, "release") };
    try {
      const scan = loadExport(exportDir);
      const first = await runPipeline({ config: config(), scan, exportDir, out, now, phase: "all", sourceKind: "export" });
      assert.equal(first.packChanged, true);
      const statePath = join(out.dataDir, "state.json");
      const state = readFileSync(statePath, "utf8");
      const status = readFileSync(join(out.dataDir, "status.json"), "utf8");
      assert.equal((JSON.parse(status) as StatusFile).state, "idle");
      for (let i = 0; i < 3; i++) {
        const again = sameServerSeenAgain(loadExport(exportDir));
        const detect = await runPipeline({ config: config(), scan: again, exportDir, out, now, phase: "detect", sourceKind: "export" });
        assert.equal(detect.changed, false);
        assert.equal(detect.packChanged, false);
        const build = await runPipeline({ config: config(), scan: again, exportDir, out, now, phase: "build", sourceKind: "export" });
        assert.equal(build.changed, false);
        assert.equal(build.version, first.version);
      }
      assert.equal(readFileSync(statePath, "utf8"), state);
      assert.equal(readFileSync(join(out.dataDir, "status.json"), "utf8"), status);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("a dry-run detect reports a real change without writing the updating banner", async () => {
    const root = mkdtempSync(join(tmpdir(), "modpack-dry-"));
    const out = { dataDir: join(root, "data"), publicDir: join(root, "public"), releaseDir: join(root, "release") };
    try {
      const scan = loadExport(exportDir);
      await runPipeline({ config: config(), scan, exportDir, out, now, phase: "all", sourceKind: "export" });
      const changed = { ...scan, loaderVersion: scan.loaderVersion + "1" };
      const dry = await runPipeline({ config: config(), scan: changed, exportDir, out, now, phase: "detect", dryRun: true, sourceKind: "export" });
      assert.equal(dry.changed, true);
      assert.equal((JSON.parse(readFileSync(join(out.dataDir, "status.json"), "utf8")) as StatusFile).state, "idle");
      const real = await runPipeline({ config: config(), scan: changed, exportDir, out, now, phase: "detect", sourceKind: "export" });
      assert.equal(real.changed, true);
      assert.equal((JSON.parse(readFileSync(join(out.dataDir, "status.json"), "utf8")) as StatusFile).state, "updating");
      assert.equal(existsSync(join(out.releaseDir, "Modpack.mrpack")), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("config files that vanish during a scan", () => {
  it("keeps every other config instead of dropping them all", async () => {
    const mod = makeJar({ "fabric.mod.json": JSON.stringify({ id: "alpha", name: "alpha", version: "1.0.0", license: "MIT" }) });
    const files: ReadOnlyFiles = {
      async list(path) {
        if (path === "mods") return [{ path: "mods/a.jar", size: mod.length, modifiedAt: null, isDir: false }];
        if (path === "config") {
          return [
            { path: "config/a.toml", size: 3, modifiedAt: null, isDir: false },
            { path: "config/spark/tmp.jfr.tmp", size: 3, modifiedAt: null, isDir: false },
            { path: "config/b.toml", size: 3, modifiedAt: null, isDir: false },
          ];
        }
        if (path === "versions") return [{ path: "versions/v/v.json", size: 10, modifiedAt: null, isDir: false }];
        return [];
      },
      async download(path) {
        if (path === "mods/a.jar") return mod;
        if (path === "config/spark/tmp.jfr.tmp") throw new Error("DatHost download failed (404) for tmp.jfr.tmp");
        if (path.startsWith("config/")) return Buffer.from("abc");
        if (path === "versions/v/v.json") return Buffer.from(JSON.stringify({ id: "fabric-loader-0.20.1-1.21.1", inheritsFrom: "1.21.1" }));
        throw new Error("unexpected " + path);
      },
    };
    const scan = await scanRemote(files, new FixtureModrinth(new Map()), { attempts: 1 });
    assert.deepEqual(scan.configs.map((file) => file.path).sort(), ["config/a.toml", "config/b.toml"]);
  });

  it("fails the scan on a real download error instead of silently dropping configs", async () => {
    const mod = makeJar({ "fabric.mod.json": JSON.stringify({ id: "alpha", name: "alpha", version: "1.0.0", license: "MIT" }) });
    const files: ReadOnlyFiles = {
      async list(path) {
        if (path === "mods") return [{ path: "mods/a.jar", size: mod.length, modifiedAt: null, isDir: false }];
        if (path === "config") return [{ path: "config/a.toml", size: 3, modifiedAt: null, isDir: false }];
        return [];
      },
      async download(path) {
        if (path === "mods/a.jar") return mod;
        throw new Error("DatHost download failed (500) for a.toml");
      },
    };
    await assert.rejects(scanRemote(files, new FixtureModrinth(new Map()), { attempts: 1 }), /500/);
  });
});
