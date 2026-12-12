import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { FixtureCurseForge, HttpCurseForge, mediafilezUrl, resolveCurseForge, toCurseForgeFile, type CfApiFile, type CfApiMod, type CfCache } from "./curseforge.ts";
import { curseforgeFingerprint } from "./murmur2.ts";
import { decideMod, isAllRightsReserved } from "./license.ts";
import { assertValidIndex, buildIndex, overrideFiles } from "./mrpack.ts";
import { buildZipManifest } from "./zipmanifest.ts";
import { packFingerprintInput } from "./run.ts";
import type { ModRecord, ScanResult, SiteConfig } from "./types.ts";

const config = { packName: "Custom Modpack", licenseAllowlist: [], excludeMods: [], manualModLinks: {} } as unknown as SiteConfig;
const hex = (algo: string, bytes: Buffer) => createHash(algo).update(bytes).digest("hex");

function jar(name: string, license: string | null, modrinth = false): ModRecord {
  const bytes = Buffer.from("PK fake jar " + name + "\n\t content " + name.repeat(3));
  return {
    fileName: name + "-1.0.jar", modId: name, name: name.toUpperCase(), version: "1.0",
    sha1: hex("sha1", bytes), sha512: hex("sha512", bytes), size: bytes.length,
    description: "", authors: [], license, categories: [], clientSide: "required", serverSide: "required", jarEnvironment: null,
    modrinth: modrinth ? { projectId: "P" + name, slug: name, versionId: "V" + name, downloadUrl: "https://cdn.modrinth.com/data/P/versions/V/" + name + "-1.0.jar" } : null,
    iconPath: null, source: modrinth ? "modrinth" : "jar", bytes,
  };
}

function cfFile(mod: ModRecord, id: number, modId: number, opts: { url?: string | null; sha1?: string } = {}): CfApiFile {
  return {
    id, modId, isAvailable: true, fileName: mod.fileName, fileLength: mod.size,
    downloadUrl: opts.url === undefined ? "https://edge.forgecdn.net/files/" + Math.floor(id / 1000) + "/" + (id % 1000) + "/" + mod.fileName : opts.url,
    fileFingerprint: curseforgeFingerprint(mod.bytes!),
    hashes: [{ value: opts.sha1 ?? mod.sha1, algo: 1 }, { value: "0".repeat(32), algo: 2 }],
  };
}
const project = (id: number, slug: string, allow: boolean | null): CfApiMod => ({ id, name: slug, slug, classId: 6, allowModDistribution: allow, links: { websiteUrl: "https://www.curseforge.com/minecraft/mc-mods/" + slug } });

function world() {
  const onModrinth = jar("sodiumish", "MIT", true);
  const open = jar("openmod", "MIT"); // allowed on CurseForge
  const closed = jar("closedmod", "MIT"); // CurseForge disallows third-party downloads
  const unknown = jar("unknownmod", "All Rights Reserved"); // nowhere
  const files = new Map<number, CfApiFile>([
    [curseforgeFingerprint(open.bytes!), cfFile(open, 5123456, 100)],
    [curseforgeFingerprint(closed.bytes!), cfFile(closed, 5200001, 200, { url: null })],
    // Modrinth's jar is also on CurseForge, but must never be asked for.
    [curseforgeFingerprint(onModrinth.bytes!), cfFile(onModrinth, 5300001, 300)],
  ]);
  const projects = new Map([[100, project(100, "openmod", true)], [200, project(200, "closedmod", false)], [300, project(300, "sodiumish", true)]]);
  return { mods: [onModrinth, open, closed, unknown], files, projects };
}
const emptyCache = (): CfCache => ({ v: 1, bySha1: {} });
const now = new Date("2026-12-12T12:00:00Z");
const scan = (mods: ModRecord[]): ScanResult => ({ minecraft: "1.21.1", loader: "neoforge", loaderVersion: "21.1.1", java: "21", mods, configs: [], detection: null });
const packPrint = (mods: ModRecord[]) => createHash("sha256").update(JSON.stringify(packFingerprintInput({ scan: scan(mods), decisions: mods.map((m) => decideMod(m, config)), config }))).digest("hex");

test("identifies non-Modrinth jars by fingerprint and leaves Modrinth jars alone", async () => {
  const w = world();
  const client = new FixtureCurseForge(w.files, w.projects);
  const report = await resolveCurseForge({ mods: w.mods, client, cache: emptyCache(), now });
  assert.equal(report.asked, 3);
  assert.deepEqual(report.resolved.map((r) => r.name).sort(), ["CLOSEDMOD", "OPENMOD"]);
  assert.deepEqual(report.unresolved, ["UNKNOWNMOD"]);
  assert.equal(w.mods[0]!.curseforge, undefined, "Modrinth stays the source");
  const open = w.mods[1]!.curseforge!;
  assert.equal(open.projectId, 100);
  assert.equal(open.fileId, 5123456);
  assert.equal(open.url, "https://www.curseforge.com/minecraft/mc-mods/openmod");
  assert.equal(open.sha1, w.mods[1]!.sha1);
  assert.deepEqual(open.downloads, [mediafilezUrl(5123456, "openmod-1.0.jar"), "https://edge.forgecdn.net/files/5123/456/openmod-1.0.jar"]);
});

test("without a key the step is skipped and nothing changes", async () => {
  const w = world();
  const before = packPrint(w.mods);
  const report = await resolveCurseForge({ mods: w.mods, client: null, cache: emptyCache(), now });
  assert.equal(report.ran, false);
  assert.match(report.reason, /CURSEFORGE_API_KEY/);
  assert.ok(w.mods.every((m) => m.curseforge === undefined));
  assert.equal(packPrint(w.mods), before);
});

test("distribution flag: allowed -> cdn, disallowed -> manual with the CurseForge page", async () => {
  const w = world();
  await resolveCurseForge({ mods: w.mods, client: new FixtureCurseForge(w.files, w.projects), cache: emptyCache(), now });
  const [mr, open, closed, unknown] = w.mods.map((m) => decideMod(m, config));
  assert.equal(mr!.action, "cdn");
  assert.equal(open!.action, "cdn");
  assert.match(open!.reason, /CurseForge CDN/);
  assert.equal(closed!.action, "manual", "MIT license, but the author disallows third-party downloads");
  assert.equal(closed!.manualLink, "https://www.curseforge.com/minecraft/mc-mods/closedmod");
  assert.equal(unknown!.action, "manual");
  // allowModDistribution true but a non-forgecdn URL is not trusted.
  const odd = toCurseForgeFile({ ...cfFile(w.mods[1]!, 1, 100), downloadUrl: "https://example.com/x.jar" }, project(100, "openmod", true));
  assert.equal(odd.allowDistribution, false);
  const off = toCurseForgeFile(cfFile(w.mods[1]!, 1, 100), { ...project(100, "openmod", true), isAvailable: false });
  assert.equal(off.available, false);
});

test("a fingerprint hit with a different sha1 is rejected", async () => {
  const w = world();
  w.files.set(curseforgeFingerprint(w.mods[1]!.bytes!), cfFile(w.mods[1]!, 5123456, 100, { sha1: "f".repeat(40) }));
  await resolveCurseForge({ mods: w.mods, client: new FixtureCurseForge(w.files, w.projects), cache: emptyCache(), now });
  assert.equal(w.mods[1]!.curseforge, undefined);
});

test("mrpack: CurseForge files use forgecdn URLs, nothing CurseForge-only is bundled", async () => {
  const w = world();
  await resolveCurseForge({ mods: w.mods, client: new FixtureCurseForge(w.files, w.projects), cache: emptyCache(), now });
  const decisions = w.mods.map((m) => decideMod(m, config));
  const index = buildIndex({ name: "Custom Modpack", summary: "", version: "1.0.0", minecraft: "1.21.1", loader: "neoforge", loaderVersion: "21.1.1", decisions });
  assertValidIndex(index);
  assert.deepEqual(index.files.map((f) => f.path), ["mods/openmod-1.0.jar", "mods/sodiumish-1.0.jar"]);
  const cf = index.files.find((f) => f.path === "mods/openmod-1.0.jar")!;
  assert.equal(cf.downloads[0], mediafilezUrl(5123456, "openmod-1.0.jar"));
  assert.ok(cf.downloads.every((u) => /^https:\/\/(mediafilez|edge)\.forgecdn\.net\//.test(u)));
  assert.equal(cf.hashes.sha512, w.mods[1]!.sha512);
  assert.equal(cf.fileSize, w.mods[1]!.size);
  assert.equal(index.files.find((f) => f.path === "mods/sodiumish-1.0.jar")!.downloads[0], w.mods[0]!.modrinth!.downloadUrl);
  assert.deepEqual(overrideFiles({ decisions, configs: [] }), [], "no jar is placed in overrides");
});

test("zip manifest: CurseForge files are listed with links, not fetched by the browser", async () => {
  const w = world();
  await resolveCurseForge({ mods: w.mods, client: new FixtureCurseForge(w.files, w.projects), cache: emptyCache(), now });
  const manifest = buildZipManifest({ version: "1.0.0", minecraft: "1.21.1", loader: "neoforge", loaderVersion: "21.1.1", decisions: w.mods.map((m) => decideMod(m, config)), packName: "Custom Modpack" });
  assert.equal(manifest.included, 1);
  assert.deepEqual(manifest.files.map((f) => f.name), ["sodiumish-1.0.jar"]);
  assert.ok(manifest.files.every((f) => f.url.startsWith("https://cdn.modrinth.com/")));
  assert.deepEqual(manifest.curseforgeFiles, [{ name: "openmod-1.0.jar", modName: "OPENMOD", page: "https://www.curseforge.com/minecraft/mc-mods/openmod", filePage: "https://www.curseforge.com/minecraft/mc-mods/openmod/files/5123456", size: w.mods[1]!.size }]);
  assert.equal(manifest.notOnModrinth, 3);
});

test("pack fingerprint: changes once when CurseForge resolves, then stays stable (cache, API errors)", async () => {
  const w = world();
  const before = packPrint(w.mods);
  const cache = emptyCache();
  const client = new FixtureCurseForge(w.files, w.projects);
  await resolveCurseForge({ mods: w.mods, client, cache, now });
  const after = packPrint(w.mods);
  assert.notEqual(after, before);
  // Next run: fresh scan objects, cache hits, no API call needed for the hits.
  const w2 = world();
  const calls = client.calls;
  await resolveCurseForge({ mods: w2.mods, client, cache, now: new Date(now.getTime() + 300_000) });
  assert.equal(packPrint(w2.mods), after);
  assert.equal(client.calls, calls, "hits and fresh misses are cached");
  // API down: cached results still used, nothing flips.
  const w3 = world();
  const failing = new FixtureCurseForge(new Map(), new Map(), true);
  const report = await resolveCurseForge({ mods: w3.mods, client: failing, cache, now: new Date(now.getTime() + 2 * 86400_000) });
  assert.match(report.reason, /API error/);
  assert.equal(packPrint(w3.mods), after);
  // Existing Modrinth-only packs keep their fingerprint rows unchanged (no "via" field).
  const rows = packFingerprintInput({ scan: scan(w3.mods), decisions: w3.mods.map((m) => decideMod(m, config)), config }).mods as Array<Record<string, unknown>>;
  assert.equal(rows.find((r) => r.id === "sodiumish")!.via, undefined);
  assert.equal(rows.find((r) => r.id === "openmod")!.via, "cf");
});

test("HTTP client: x-api-key header, fingerprint endpoint for game 432, no key in errors", async () => {
  const seen: Array<{ url: string; key: string | null; body: string }> = [];
  const fake = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    seen.push({ url, key: headers["x-api-key"] ?? null, body: String(init.body) });
    if (url.endsWith("/v1/mods")) return new Response("nope", { status: 403 });
    return new Response(JSON.stringify({ data: { exactMatches: [{ id: 1, file: { id: 9, modId: 1, fileName: "a.jar", fileLength: 1, fileFingerprint: 4294967295 } }] } }), { status: 200 });
  }) as unknown as typeof fetch;
  const client = new HttpCurseForge("$2a$10$secretsecret", fake);
  const hits = await client.byFingerprints([4294967295]);
  assert.equal(hits.get(4294967295)?.id, 9);
  assert.equal(seen[0]!.url, "https://api.curseforge.com/v1/fingerprints/432");
  assert.equal(seen[0]!.key, "$2a$10$secretsecret");
  assert.deepEqual(JSON.parse(seen[0]!.body), { fingerprints: [4294967295] });
  await assert.rejects(client.mods([1]), (error: Error) => /HTTP 403/.test(error.message) && !error.message.includes("secret"));
});

test("'All Right Reserved' (no s) counts as All-Rights-Reserved", () => {
  assert.equal(isAllRightsReserved("All Right Reserved"), true);
  assert.equal(decideMod(jar("farm", "All Right Reserved"), config).action, "manual");
});
