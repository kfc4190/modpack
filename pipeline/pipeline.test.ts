import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { makeJar } from "./jar.ts";
import { FixtureModrinth, type ModrinthProject, type ModrinthVersion, type ResolvedMod } from "./modrinth.ts";
import { readMrpack } from "./mrpack.ts";
import { loadClientMods } from "./client-mods.ts";
import { runPipeline, type StatusFile } from "./run.ts";
import { loadExport, scanLocal } from "./scan.ts";
import { runProbe, type RemoteExec } from "./ssh.ts";
import type { SiteConfig } from "./types.ts";
import { encodePng, sha1 } from "./util.ts";
import { needsDownload } from "./ftp.ts";

const exportDir = new URL("../fixtures/export/", import.meta.url).pathname;
const now = new Date("2026-12-08T10:20:00.000Z");

function config(partial: Partial<SiteConfig> = {}): SiteConfig {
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
    ...partial,
  };
}

function outDirs(root: string) {
  return {
    dataDir: join(root, "data"),
    publicDir: join(root, "public"),
    releaseDir: join(root, "release"),
  };
}

describe("export pipeline", () => {
  it("builds the real snapshot into a valid pack and does nothing the second time", async () => {
    const root = mkdtempSync(join(tmpdir(), "modpack-export-"));
    const seen: StatusFile[] = [];
    try {
      const scan = loadExport(exportDir);
      const first = await runPipeline({
        config: config(),
        scan,
        exportDir,
        out: outDirs(root),
        now,
        phase: "all",
        sourceKind: "export",
        onStatus: (status) => seen.push(status),
      });
      assert.equal(first.changed, true);
      assert.equal(first.version, "1.0.0");
      assert.equal(seen[0]?.state, "updating");
      assert.ok((seen[0]?.etaSeconds ?? 0) > 60);

      const packed = readMrpack(readFileSync(join(root, "release", "Modpack.mrpack")));
      assert.equal(packed.index.formatVersion, 1);
      assert.equal(packed.index.game, "minecraft");
      assert.equal(packed.index.name, "Modpack");
      assert.equal(packed.index.versionId, "1.0.0");
      assert.equal(packed.index.dependencies.minecraft, "1.21.11");
      assert.equal(packed.index.dependencies["fabric-loader"], "0.20.1");
      const names = packed.index.files.map((file) => file.path);
      assert.equal(names.length, 6);
      assert.ok(names.some((name) => name.includes("modmenu")));
      assert.ok(names.some((name) => name.includes("dnstnotb")));
      assert.ok(names.some((name) => name.includes("voicechat")));
      assert.equal(names.some((name) => name.includes("rimulib") || name.includes("shooting-star")), false);
      assert.equal(packed.names.some((name) => name.includes("rimulib") || name.includes("shooting-star")), false);
      for (const file of packed.index.files) {
        assert.match(file.downloads[0] ?? "", /^https:\/\/cdn\.modrinth\.com\//);
      }

      const mods = JSON.parse(readFileSync(join(root, "data", "mods.json"), "utf8")) as {
        mods: Array<{ name: string; manual: boolean; inPack: boolean; authors: string[]; manualLink: string }>;
      };
      const manual = mods.mods.filter((mod) => mod.manual);
      assert.deepEqual(
        manual.map((mod) => mod.name).sort(),
        ["Rimulib", "The Shooting Star (Demo)"],
      );
      assert.ok(manual.every((mod) => mod.authors.includes("rimuru.dev") && mod.manualLink === "" && mod.inPack === false));
      const voice = mods.mods.find((mod) => mod.name === "Simple Voice Chat");
      assert.equal(voice?.inPack, true);

      // "Download all mods" manifest: same CDN files as the .mrpack, served from public/ for the browser zip.
      const zipManifest = JSON.parse(readFileSync(join(root, "public", "mods-manifest.json"), "utf8")) as {
        zipName: string; total: number; included: number; files: Array<{ name: string; url: string; sha512: string }>;
      };
      assert.equal(zipManifest.zipName, "Modpack-mods-1.0.0.zip");
      assert.equal(zipManifest.included, 6);
      assert.equal(zipManifest.total, 8);
      assert.deepEqual(
        zipManifest.files.map((file) => `mods/${file.name}`).sort(),
        names.slice().sort(),
      );
      assert.ok(zipManifest.files.every((file) => file.url.startsWith("https://cdn.modrinth.com/") && /^[a-f0-9]{128}$/.test(file.sha512)));
      assert.deepEqual(JSON.parse(readFileSync(join(root, "data", "zip-manifest.json"), "utf8")), zipManifest);

      const theme = JSON.parse(readFileSync(join(root, "data", "theme.json"), "utf8")) as {
        applied: string;
        needsConfirmation: boolean;
        detection: { ambiguous: boolean; dominant: string };
      };
      assert.equal(theme.applied, "classic");
      assert.equal(theme.needsConfirmation, false);
      assert.equal(theme.detection.ambiguous, true);
      assert.equal(theme.detection.dominant, "pvp");

      const wiki = JSON.parse(readFileSync(join(root, "data", "wiki.json"), "utf8")) as {
        entries: Array<{ kind: string; slug: string; description: string }>;
      };
      assert.equal(wiki.entries.some((entry) => entry.kind === "mob"), false);
      assert.match(wiki.entries.find((entry) => entry.slug === "stellar-remote")?.description ?? "", /weathered TV remote/);

      const changelog = JSON.parse(readFileSync(join(root, "data", "changelog.json"), "utf8")) as {
        entries: Array<{ version: string; added: unknown[]; manual: unknown[] }>;
      };
      assert.equal(changelog.entries[0]?.version, "1.0.0");
      assert.equal(changelog.entries[0]?.added.length, 6);
      assert.equal(changelog.entries[0]?.manual.length, 2);

      const robots = readFileSync(join(root, "public", "robots.txt"), "utf8");
      const sitemap = readFileSync(join(root, "public", "sitemap.xml"), "utf8");
      assert.match(robots, /Disallow: \/modpack\/orbit-ledger-4c8e/);
      assert.equal(sitemap.includes("orbit-ledger-4c8e"), false);
      const dumped = readFileSync(join(root, "data", "runs.json"), "utf8");
      assert.equal(dumped.toLowerCase().includes("mudpack"), false);
      assert.equal(dumped.includes("6a7e60328d5275b6d54022a4"), false);

      const second = await runPipeline({
        config: config(),
        scan: loadExport(exportDir),
        exportDir,
        out: outDirs(root),
        now,
        phase: "all",
        sourceKind: "export",
      });
      assert.equal(second.changed, false);
      assert.equal(second.version, "1.0.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("publishes the updating banner before the pack exists", async () => {
    const root = mkdtempSync(join(tmpdir(), "modpack-detect-"));
    try {
      const detect = await runPipeline({
        config: config(),
        scan: loadExport(exportDir),
        exportDir,
        out: outDirs(root),
        now,
        phase: "detect",
        sourceKind: "export",
      });
      assert.equal(detect.changed, true);
      const status = JSON.parse(readFileSync(join(root, "data", "status.json"), "utf8")) as StatusFile;
      assert.equal(status.state, "updating");
      assert.match(status.message, /being prepared/);
      assert.equal(readFileSync(join(root, "release", "Modpack.mrpack"), "utf8").length > 0, false);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("local server folder", () => {
  it("diffs a fixture server, excludes ARR and server-only mods, and keeps client mods", async () => {
    const root = mkdtempSync(join(tmpdir(), "modpack-server-"));
    const server = join(root, "server");
    const project = join(root, "project");
    try {
      mkdirSync(join(server, "mods"), { recursive: true });
      mkdirSync(join(server, "config"), { recursive: true });
      mkdirSync(join(server, "versions", "fabric-loader-0.20.1-1.21.11"), { recursive: true });
      mkdirSync(join(project, "client-mods"), { recursive: true });
      writeFileSync(
        join(server, "versions", "fabric-loader-0.20.1-1.21.11", "fabric-loader-0.20.1-1.21.11.json"),
        JSON.stringify({ id: "fabric-loader-0.20.1-1.21.11", inheritsFrom: "1.21.11" }),
      );
      writeFileSync(join(server, "config", "hello-client.toml"), "greeting=hello\n");
      writeFileSync(join(server, "config", "hello-server.toml"), "ops=true\n");
      const pebble = encodePng(16, 16, new Uint8Array(16 * 16 * 4).fill(255));
      const alpha = makeJar({
        "fabric.mod.json": JSON.stringify({
          id: "alpha",
          name: "Alpha Path",
          version: "1.0.0",
          description: "A small path.",
          authors: ["Ada"],
          license: "MIT",
        }),
        "assets/alpha/lang/en_us.json": JSON.stringify({ "item.alpha.pebble": "Pebble" }),
        "assets/alpha/textures/item/pebble.png": pebble,
      });
      const beta = makeJar({
        "fabric.mod.json": JSON.stringify({
          id: "beta",
          name: "Beta Reserved",
          version: "1.0.0",
          license: "All-Rights-Reserved",
          authors: ["rimuru.dev"],
          description: "Do not redistribute.",
        }),
      });
      const gamma = makeJar({
        "fabric.mod.json": JSON.stringify({ id: "gamma", name: "Gamma", version: "1.2.0", license: "MIT" }),
      });
      const delta = makeJar({
        "fabric.mod.json": JSON.stringify({ id: "delta", name: "Delta Server", version: "1.0.0", license: "MIT" }),
      });
      const minimap = makeJar({
        "fabric.mod.json": JSON.stringify({
          id: "minimap",
          name: "Mini Map",
          version: "2.0.0",
          license: "MIT",
          environment: "client",
        }),
      });
      writeFileSync(join(server, "mods", "alpha.jar"), alpha);
      writeFileSync(join(server, "mods", "beta.jar"), beta);
      writeFileSync(join(server, "mods", "gamma.jar"), gamma);
      writeFileSync(join(server, "mods", "delta.jar"), delta);
      writeFileSync(join(project, "client-mods", "minimap.jar"), minimap);

      const resolved = (hash: string, slug: string, sides: { client: string; server: string }): [string, ResolvedMod] => {
        const version: ModrinthVersion = {
          id: slug,
          project_id: slug,
          version_number: "1",
          files: [{ hashes: { sha1: hash }, url: `https://cdn.modrinth.com/data/${slug}.jar`, filename: `${slug}.jar`, primary: true, size: 10 }],
        };
        const projectInfo: ModrinthProject = {
          id: slug,
          slug,
          title: slug,
          description: slug,
          categories: [],
          client_side: sides.client,
          server_side: sides.server,
        };
        return [hash, { version, project: projectInfo }];
      };
      const lookup = new FixtureModrinth(
        new Map([
          resolved(sha1(gamma), "gamma", { client: "required", server: "required" }),
          resolved(sha1(delta), "delta", { client: "unsupported", server: "required" }),
          resolved(sha1(minimap), "minimap", { client: "required", server: "unsupported" }),
        ]),
      );
      const site = config({
        theme: "auto",
        clientMods: [{ path: "client-mods/minimap.jar" }],
        source: { mode: "local", exportDir: "", localPath: server },
      });
      let scan = await scanLocal(server, lookup);
      scan.mods.push(...(await loadClientMods(site, project, lookup, new Set(scan.mods.map((mod) => mod.modId)))));
      const first = await runPipeline({
        config: site,
        scan,
        out: outDirs(project),
        now,
        phase: "all",
        sourceKind: "local",
        wikiHash: "local-1",
      });
      assert.equal(first.version, "1.0.0");
      const packed = readMrpack(readFileSync(join(project, "release", "Modpack.mrpack")));
      const paths = [...packed.index.files.map((file) => file.path), ...packed.names];
      assert.ok(paths.some((path) => path.includes("gamma")));
      assert.ok(paths.some((path) => path.includes("minimap")));
      assert.ok(paths.some((path) => path.includes("overrides/mods/alpha.jar")));
      assert.ok(paths.some((path) => path.includes("overrides/config/hello-client.toml")));
      assert.equal(paths.some((path) => path.includes("beta")), false);
      assert.equal(paths.some((path) => path.includes("delta")), false);
      assert.equal(paths.some((path) => path.includes("hello-server")), false);
      const wiki = JSON.parse(readFileSync(join(project, "data", "wiki.json"), "utf8")) as {
        entries: Array<{ slug: string; title: string }>;
      };
      assert.ok(wiki.entries.some((entry) => entry.slug === "pebble" && entry.title === "Pebble"));
      const theme = JSON.parse(readFileSync(join(project, "data", "theme.json"), "utf8")) as {
        needsConfirmation: boolean;
        applied: string;
      };
      assert.equal(theme.needsConfirmation, true);
      assert.equal(theme.applied, "classic");

      const gammaNext = makeJar({
        "fabric.mod.json": JSON.stringify({ id: "gamma", name: "Gamma", version: "1.3.0", license: "MIT" }),
      });
      writeFileSync(join(server, "mods", "gamma.jar"), gammaNext);
      const lookupNext = new FixtureModrinth(
        new Map([
          resolved(sha1(gammaNext), "gamma", { client: "required", server: "required" }),
          resolved(sha1(delta), "delta", { client: "unsupported", server: "required" }),
          resolved(sha1(minimap), "minimap", { client: "required", server: "unsupported" }),
        ]),
      );
      scan = await scanLocal(server, lookupNext);
      scan.mods.push(...(await loadClientMods(site, project, lookupNext, new Set(scan.mods.map((mod) => mod.modId)))));
      const second = await runPipeline({
        config: site,
        scan,
        out: outDirs(project),
        now: new Date("2026-12-09T10:20:00.000Z"),
        phase: "all",
        sourceKind: "local",
        wikiHash: "local-1",
      });
      assert.equal(second.version, "1.0.1");
      const changelog = JSON.parse(readFileSync(join(project, "data", "changelog.json"), "utf8")) as {
        entries: Array<{ version: string; updated: Array<{ name: string; from: string; version: string }> }>;
      };
      assert.equal(changelog.entries[0]?.version, "1.0.1");
      assert.equal(changelog.entries[0]?.updated[0]?.from, "1.2.0");
      assert.equal(changelog.entries[0]?.updated[0]?.version, "1.3.0");

      const third = await runPipeline({
        config: site,
        scan,
        out: outDirs(project),
        now: new Date("2026-12-09T10:20:00.000Z"),
        phase: "all",
        sourceKind: "local",
        wikiHash: "local-1",
      });
      assert.equal(third.changed, false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("remote helpers", () => {
  it("probe.py hashes a server folder the same way node does", () => {
    const root = mkdtempSync(join(tmpdir(), "modpack-probe-"));
    try {
      mkdirSync(join(root, "mods"), { recursive: true });
      const jar = makeJar({ "fabric.mod.json": JSON.stringify({ id: "probe", name: "Probe", version: "1" }) });
      writeFileSync(join(root, "mods", "probe.jar"), jar);
      const raw = execFileSync("python3", [join(import.meta.dirname, "remote", "probe.py"), root], { encoding: "utf8" });
      const parsed = JSON.parse(raw) as { mods: Array<{ sha1: string }> };
      assert.equal(parsed.mods[0]?.sha1, sha1(jar));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("parses a fake SSH probe without writing", async () => {
    const remote: RemoteExec = {
      async exec() {
        return {
          code: 0,
          stdout: JSON.stringify({ mods: [], configs: [], evidence: [], jarVersions: [] }),
          stderr: "",
        };
      },
      async readFile() {
        throw new Error("should not download when the probe lists nothing");
      },
      end() {},
    };
    const result = await runProbe(remote, "/server");
    assert.deepEqual(result.mods, []);
    const source = readFileSync(new URL("./ssh.ts", import.meta.url), "utf8");
    assert.equal(source.includes("fastPut"), false);
    assert.equal(source.includes("createWriteStream"), false);
  });

  it("skips an FTP download when size and time match the cache", () => {
    const file = { path: "mods/a.jar", size: 10, modifiedAt: 5 };
    assert.equal(needsDownload(file, new Map([[file.path, { size: 10, modifiedAt: 5 }]])), false);
    assert.equal(needsDownload(file, new Map([[file.path, { size: 9, modifiedAt: 5 }]])), true);
  });
});
