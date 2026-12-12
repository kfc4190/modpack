import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { announceDiscord } from "./announce.ts";
import { diffMods, type ModSnap } from "./changelog.ts";
import { historyFromDownloadStats, mergeHistory, estimateEta, type EtaHistory } from "./eta.ts";
import { decideMod } from "./license.ts";
import { jarAssets } from "./jarassets.ts";
import { fetchGallery, type ModLinks } from "./links.ts";
import { assertValidIndex, buildIndex, buildMrpack, overrideFiles } from "./mrpack.ts";
import { redact, type SecretBag } from "./redact.ts";
import type { ConfigFile, Decision, ScanResult, SiteConfig, SkinId } from "./types.ts";
import { SKINS } from "./types.ts";
import { resolveTheme } from "./theme.ts";
import { faviconPng, formatDate, formatEta, genericMobPng, includedPath, sha1, sha256, slugify } from "./util.ts";
import { bump, classifyBump } from "./version.ts";
import { buildZipManifest } from "./zipmanifest.ts";
import { mergeExtras, type ExtraMod } from "./extras.ts";
import { buildJarWiki } from "./wikibuild.ts";
import { loadSources } from "./extwiki.ts";
import { loadLang, wikiFromLang, type TextureFile, type WikiEntry } from "./wiki.ts";
import { unzipSync, strFromU8 } from "fflate";

export type Phase = "all" | "detect" | "build";

export type RunOptions = {
  config: SiteConfig;
  scan: ScanResult;
  exportDir?: string;
  out: { dataDir: string; publicDir: string; releaseDir: string };
  now: Date;
  phase: Phase;
  /** Detect only: report whether something changed without writing the updating banner state. */
  dryRun?: boolean;
  sourceKind: string;
  secrets?: SecretBag;
  onStatus?: (status: StatusFile) => void;
  wikiHash?: string;
  /** Verified install links keyed by jar sha1 (see links.ts). */
  links?: Map<string, ModLinks>;
  /** Pack name/summary found on the server (modrinth.index.json, pack.toml, motd). */
  packMeta?: { name: string | null; summary: string | null; source: string | null };
  /** The pack's declared identity as found online (or from config). */
  identity?: import("./identity.ts").Identity | null;
  /** Whether config.serverHost resolves in DNS right now. null when unknown or not checked. */
  dnsResolves?: boolean | null;
  /** Client-side extras from admin/extra-mods.json (read-only; see extras.ts). Merged after the server mods. */
  extras?: ExtraMod[];
};

export type StatusFile = {
  state: "idle" | "updating";
  message: string;
  startedAt: string | null;
  etaSeconds: number | null;
  etaLabel: string | null;
};

type StateFile = {
  packVersion: string;
  packFingerprint: string;
  siteFingerprint: string;
  appliedTheme: string;
  minecraft: string;
  loader: string;
  loaderVersion: string;
  mods: Record<string, ModSnap>;
  packUpdatedAt: string;
};

export type RunResult = {
  changed: boolean;
  packChanged: boolean;
  version: string | null;
  action: "none" | "updated" | "site";
};

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function snaps(decisions: Decision[], actions: Array<Decision["action"]>): ModSnap[] {
  return decisions
    .filter((decision) => actions.includes(decision.action))
    .map((decision) => ({
      id: decision.mod.modId,
      name: decision.mod.name,
      version: decision.mod.version,
      slug: slugify(decision.mod.name),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The pack fingerprint depends only on what a player installs: Minecraft version, loader and
 * loader version, and the sorted mod set (id, file name, version, content hash, how it is
 * delivered). Config files are left out on purpose: the running server rewrites them, and a
 * transient file under config/ (a spark profiler temp file, a log) must never start a release.
 * Timestamps, download URLs and display names are left out for the same reason.
 */
export function packFingerprintInput(input: { scan: ScanResult; decisions: Decision[]; config?: Pick<SiteConfig, "packName"> }) {
  const byKey = (a: { id: string; file: string }, b: { id: string; file: string }) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : a.file < b.file ? -1 : a.file > b.file ? 1 : 0;
  const row = (decision: Decision) => ({
    id: decision.mod.modId,
    file: decision.mod.fileName,
    version: decision.mod.version,
    sha512: decision.mod.sha512,
  });
  return {
    // The pack name is written into modrinth.index.json, so renaming the pack is a real (one-off) change.
    name: input.config?.packName ?? null,
    mc: input.scan.minecraft,
    loader: input.scan.loader,
    loaderVersion: input.scan.loaderVersion,
    mods: input.decisions
      .filter((decision) => decision.action === "cdn" || decision.action === "override")
      .map((decision) => ({ ...row(decision), action: decision.action, ...(decision.action === "cdn" && !decision.mod.modrinth && decision.mod.curseforge ? { via: "cf" } : {}), ...(decision.mod.origin === "admin" ? { extra: true, env: [decision.mod.clientSide, decision.mod.serverSide] } : {}) }))
      .sort(byKey),
    manual: input.decisions
      .filter((decision) => decision.action === "manual")
      .map(row)
      .sort(byKey),
  };
}

export function fingerprints(input: {
  scan: ScanResult;
  decisions: Decision[];
  config: SiteConfig;
  wikiHash: string;
  extra?: unknown;
}): { pack: string; site: string } {
  const pack = packFingerprintInput(input);
  const site = {
    pack,
    theme: input.config.theme,
    host: input.config.serverHost,
    port: input.config.serverPort,
    voice: input.config.voiceChatPort,
    links: input.config.manualModLinks,
    summary: input.config.summary,
    wiki: input.wikiHash,
    extra: input.extra ?? null,
    fallback: input.config.fallbackAddress ?? null,
    dl: input.config.downloadLinks ?? null,
    dnsWarning: input.config.dnsWarning ?? "auto",
  };
  return { pack: sha256(JSON.stringify(pack)), site: sha256(JSON.stringify(site)) };
}

function changedBytes(decisions: Decision[], previous: StateFile | null): number {
  const prev = previous?.mods ?? {};
  let bytes = 0;
  for (const decision of decisions) {
    if (decision.action !== "cdn" && decision.action !== "override") continue;
    const old = prev[decision.mod.modId];
    if (!old || old.version !== decision.mod.version) bytes += decision.mod.size;
  }
  if (!previous) {
    bytes = decisions
      .filter((decision) => decision.action === "cdn" || decision.action === "override")
      .reduce((sum, decision) => sum + decision.mod.size, 0);
  }
  return bytes;
}

export function buildWikiEntries(scan: ScanResult, exportDir?: string, modsOnly = false): {
  entries: WikiEntry[];
  textures: Map<string, Buffer>;
} {
  const entries: WikiEntry[] = [];
  const textures = new Map<string, Buffer>();
  for (const mod of scan.mods) {
    entries.push({
      kind: "mod",
      slug: slugify(mod.name),
      title: mod.name,
      modId: mod.modId,
      modName: mod.name,
      modSlug: slugify(mod.name),
      description: mod.description || `${mod.name} is part of this server.`,
      icon: null,
      sheet: false,
      extra: [],
    });
  }
  const fromJars = !modsOnly && scan.mods.some((mod) => mod.bytes);
  if (modsOnly) return { entries, textures };
  if (fromJars) {
    for (const mod of scan.mods) {
      if (!mod.bytes) continue;
      const assets = jarAssets(mod.bytes, scan.minecraft);
      if (!Object.keys(assets.lang).length) continue;
      const fromLang = wikiFromLang({ lang: assets.lang, modId: mod.modId, modName: mod.name, modSlug: slugify(mod.name), textures: assets.textures });
      for (const entry of fromLang) {
        const file = assets.textures.find((texture) => texture.name === entry.icon);
        if (file && entry.icon) {
          const dest = `wiki-icons/${entry.kind}-${entry.slug}.png`;
          textures.set(dest, file.bytes);
          entry.icon = dest;
        } else {
          entry.icon = null;
        }
        entries.push(entry);
      }
    }
  } else if (exportDir) {
    const langPath = join(exportDir, "wiki-content", "shooting-star-lang-en_us.json");
    const textureDir = join(exportDir, "wiki-content", "shooting-star-textures");
    if (existsSync(langPath) && existsSync(textureDir)) {
      const files: TextureFile[] = readdirSync(textureDir)
        .filter((name) => name.endsWith(".png"))
        .map((name) => {
          const bytes = readFileSync(join(textureDir, name));
          return { name, relative: name, bytes };
        });
      const mod = scan.mods.find((item) => item.modId === "shooting_star_demo_multi");
      const fromLang = wikiFromLang({
        lang: loadLang(langPath),
        modId: mod?.modId ?? "shooting_star_demo_multi",
        modName: mod?.name ?? "The Shooting Star (Demo)",
        modSlug: slugify(mod?.name ?? "The Shooting Star (Demo)"),
        textures: files,
      });
      for (const entry of fromLang) {
        const file = files.find((texture) => texture.name === entry.icon);
        if (file && entry.icon) {
          const dest = `wiki-icons/${entry.kind}-${entry.slug}.png`;
          textures.set(dest, file.bytes);
          entry.icon = dest;
        } else {
          entry.icon = null;
        }
        entries.push(entry);
      }
    }
  }
  for (const mod of scan.mods) {
    if (!mod.bytes) continue;
    let zip: Record<string, Uint8Array>;
    try {
      zip = unzipSync(mod.bytes);
    } catch {
      continue;
    }
    const langPath = Object.keys(zip).find((name) => name.endsWith("/lang/en_us.json"));
    if (!langPath) continue;
    const lang = JSON.parse(strFromU8(zip[langPath]!)) as Record<string, string>;
    const textureFiles: TextureFile[] = Object.entries(zip)
      .filter(([name]) => name.endsWith(".png"))
      .map(([name, bytes]) => ({
        name: name.split("/").pop() ?? name,
        relative: name,
        bytes: Buffer.from(bytes),
      }));
    const fromJar = wikiFromLang({
      lang,
      modId: mod.modId,
      modName: mod.name,
      modSlug: slugify(mod.name),
      textures: textureFiles,
    });
    for (const entry of fromJar) {
      if (entries.some((have) => have.kind === entry.kind && have.slug === entry.slug)) continue;
      const file = textureFiles.find((texture) => texture.name === entry.icon);
      if (file) {
        const dest = `wiki-icons/${entry.kind}-${entry.slug}.png`;
        textures.set(dest, file.bytes);
        entry.icon = dest;
      } else entry.icon = null;
      entries.push(entry);
    }
  }
  return { entries, textures };
}

/** Pack-page buttons, CurseForge first. Only verified pages: "auto" takes the identity lookup's checked URLs. */
export function packLinks(
  setting: { curseforge: string; modrinth: string } | undefined,
  identity: { curseforgeUrl: string | null; modrinthUrl: string | null; verified: boolean } | null | undefined,
): { curseforge: string | null; modrinth: string | null } {
  const pick = (value: string | undefined, found: string | null | undefined) => {
    if (value === "") return null;
    if (value && value !== "auto") return /^https:\/\//.test(value) ? value : null;
    return identity?.verified && found ? found : null;
  };
  return { curseforge: pick(setting?.curseforge, identity?.curseforgeUrl), modrinth: pick(setting?.modrinth, identity?.modrinthUrl) };
}

function loaderLabel(loader: string): string {
  if (loader === "fabric") return "Fabric";
  if (loader === "quilt") return "Quilt";
  if (loader === "forge") return "Forge";
  if (loader === "neoforge") return "NeoForge";
  return loader;
}

export async function runPipeline(options: RunOptions): Promise<RunResult> {
  const started = Date.now();
  const { config, scan, out } = options;
  const secrets = options.secrets ?? {};
  const safe = (text: string) => redact(text, secrets);
  const wikiHash = options.wikiHash ?? (options.exportDir ? sha1(readFileSync(join(options.exportDir, "wiki-content", "shooting-star-lang-en_us.json"))) : "none");
  const keptConfigs = scan.configs.filter((file) =>
    includedPath(file.path, config.configInclude, config.configExclude),
  );
  // Server mods first, then the owner's client-side extras (a mod on both keeps the server version).
  const merged = mergeExtras(scan.mods, options.extras ?? []);
  const allMods = merged.mods;
  const decisions = allMods.map((mod) => decideMod(mod, config));
  const showDnsWarning = config.dnsWarning === "on" ? true : config.dnsWarning === "off" ? false : options.dnsResolves === false;
  const prints = fingerprints({
    scan,
    decisions,
    config,
    wikiHash,
    extra: { showDnsWarning, identity: options.identity ? [options.identity.name, options.identity.description, options.identity.pageUrl] : null, dominant: scan.detection?.dominant, ambiguous: scan.detection?.ambiguous },
  });
  const statePath = join(out.dataDir, "state.json");
  const statusPath = join(out.dataDir, "status.json");
  const previous = readJson<StateFile | null>(statePath, null);
  const historyPath = join(out.dataDir, "eta-history.json");
  let history = readJson<EtaHistory>(historyPath, { samples: [] });
  if (options.exportDir) {
    const statsPath = join(options.exportDir, "download-stats.json");
    if (existsSync(statsPath)) {
      history = mergeHistory(history, historyFromDownloadStats(JSON.parse(readFileSync(statsPath, "utf8"))));
    }
  }
  const forced = process.env.FORCE_SITE === "true";
  const same = !forced && previous?.packFingerprint === prints.pack && previous.siteFingerprint === prints.site;
  if (same && options.phase !== "build") {
    return { changed: false, packChanged: false, version: previous?.packVersion ?? null, action: "none" };
  }
  if (same && options.phase === "build") {
    const status = readJson<StatusFile | null>(statusPath, null);
    if (status?.state === "idle") {
      return { changed: false, packChanged: false, version: previous?.packVersion ?? null, action: "none" };
    }
  }

  const bytes = changedBytes(decisions, previous);
  const etaSource = history.samples.some((sample) => sample.source === "dathost") ? "dathost" : options.sourceKind;
  const eta = estimateEta({
    source: etaSource,
    bytes: bytes || allMods.reduce((sum, mod) => sum + mod.size, 0),
    mods: Math.max(1, decisions.filter((decision) => decision.action === "cdn" || decision.action === "override").length),
    history,
  });
  const updating: StatusFile = {
    state: "updating",
    message: "The new modpack is being prepared",
    startedAt: options.now.toISOString(),
    etaSeconds: Math.round(eta.seconds),
    etaLabel: formatEta(eta.seconds),
  };
  options.onStatus?.(updating);
  if (options.phase === "detect") {
    if (!options.dryRun) writeJson(statusPath, updating);
    return { changed: true, packChanged: prints.pack !== previous?.packFingerprint, version: previous?.packVersion ?? null, action: "updated" };
  }

  const packChanged = !previous || previous.packFingerprint !== prints.pack;
  const included = snaps(decisions, ["cdn", "override"]);
  const diff = diffMods(Object.values(previous?.mods ?? {}), included);
  let kind = classifyBump({
    hadPrevious: Boolean(previous),
    minecraftChanged: Boolean(previous && previous.minecraft !== scan.minecraft),
    loaderChanged: Boolean(
      previous && (previous.loader !== scan.loader || previous.loaderVersion !== scan.loaderVersion),
    ),
    added: diff.added.length,
    removed: diff.removed.length,
    updated: diff.updated.length,
    configChanged: false,
  });
  if (packChanged && previous && kind === "none") kind = "patch";
  const version = packChanged ? bump(previous?.packVersion ?? null, previous ? kind : "initial") : previous?.packVersion ?? "1.0.0";
  const theme = resolveTheme({
    detection:
      scan.detection ?? {
        method: "No detection file.",
        dominant: "classic",
        runnerUp: null,
        ambiguous: true,
        reason: "No theme scores were produced.",
        scores: {},
        sharePercent: {},
      },
    config,
    previousApplied: previous?.appliedTheme ?? null,
  });
  const manual = decisions.filter((decision) => decision.action === "manual");
  const packSummary = options.packMeta?.summary || config.summary || derivedSummary(scan, included.length + manual.length);
  const index = buildIndex({
    name: config.packName,
    summary: packSummary,
    version,
    minecraft: scan.minecraft,
    loader: scan.loader,
    loaderVersion: scan.loaderVersion,
    decisions,
  });
  assertValidIndex(index);
  let mrpack = buildMrpack({ index, overrides: overrideFiles({ decisions, configs: keptConfigs }) });
  // Zip timestamps differ on every build. When the pack content did not change, keep the
  // published bytes so the SHA1 on the site matches the GitHub Release asset.
  const publishedPath = join(out.releaseDir, config.packAssetName);
  if (!packChanged && existsSync(publishedPath)) mrpack = readFileSync(publishedPath);
  mkdirSync(out.releaseDir, { recursive: true });
  mkdirSync(join(out.publicDir, "downloads"), { recursive: true });
  mkdirSync(join(out.publicDir, "icons"), { recursive: true });
  const mrpackPath = join(out.releaseDir, config.packAssetName);
  writeFileSync(mrpackPath, mrpack);

  const hasJars = scan.mods.some((mod) => mod.bytes);
  const wikiBase = buildWikiEntries(scan, options.exportDir, hasJars);
  let entries = wikiBase.entries;
  const textures = wikiBase.textures;
  let modExternal = new Map<string, import("./extwiki.ts").ExtLookup>();
  let wikiStats: import("./wikibuild.ts").WikiStats | null = null;
  if (hasJars) {
    // Real jars: rebuild the wiki from models, recipes and loot tables (see wikibuild.ts). Textures are written there.
    textures.clear();
    const oldEntries = readJson<{ entries: WikiEntry[] }>(join(out.dataDir, "wiki.json"), { entries: [] }).entries;
    const built = await buildJarWiki({
      mods: scan.mods,
      minecraft: scan.minecraft,
      publicDir: out.publicDir,
      dataDir: out.dataDir,
      sources: loadSources(join(out.dataDir, "wiki-sources.json")),
      extCacheDir: join(out.dataDir, "wiki-ext"),
      oldEntries,
    });
    entries = [...wikiBase.entries.filter((entry) => entry.kind === "mod"), ...built.entries];
    modExternal = built.modExternal;
    wikiStats = built.stats;
  }
  for (const [path, bytes] of textures) {
    const dest = join(out.publicDir, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
  const iconFor = new Map<string, string>();
  for (const mod of scan.mods) {
    if (!mod.bytes) continue;
    const assets = jarAssets(mod.bytes, scan.minecraft);
    if (!assets.icon) continue;
    const destRel = `mod-icons/${slugify(mod.name)}${assets.iconExt}`;
    const dest = join(out.publicDir, destRel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, assets.icon);
    iconFor.set(mod.modId, destRel);
  }
  // Icons downloaded from the verified Modrinth/CurseForge page (see links.ts fetchIcons) when the jar has none.
  for (const mod of allMods) {
    if (iconFor.has(mod.modId)) continue;
    for (const ext of [".png", ".webp", ".jpg", ".jpeg", ".gif"]) {
      const rel = `mod-icons/${slugify(mod.name)}${ext}`;
      if (existsSync(join(out.publicDir, rel))) {
        iconFor.set(mod.modId, rel);
        break;
      }
    }
  }
  if (options.exportDir) {
    for (const mod of scan.mods) {
      if (!mod.iconPath) continue;
      const source = join(options.exportDir, mod.iconPath);
      if (!existsSync(source)) continue;
      const destRel = `mod-icons/${slugify(mod.name)}${extname(mod.iconPath)}`;
      const dest = join(out.publicDir, destRel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(source, dest);
      iconFor.set(mod.modId, destRel);
    }
  }
  for (const entry of entries) {
    if (entry.kind !== "mod") continue;
    entry.icon = iconFor.get(entry.modId) ?? null;
    const verified = scan.mods.find((mod) => mod.modId === entry.modId);
    const summary = verified ? options.links?.get(verified.sha1)?.summary : null;
    if (summary) entry.description = summary;
    const ext = modExternal.get(entry.slug);
    if (ext) {
      entry.wiki = { url: ext.page.url, title: ext.page.title, source: ext.source.name, sourceId: ext.source.id, license: ext.source.license, licenseUrl: ext.source.licenseUrl };
    }
  }
  writeFileSync(join(out.publicDir, "favicon.png"), faviconPng());
  writeFileSync(join(out.publicDir, "icons", "generic-mob.png"), genericMobPng());

  const address = `${config.serverHost}:${config.serverPort}`;
  const downloadUrl = `https://github.com/${config.githubRepo}/releases/latest/download/${config.packAssetName}`;
  const packUpdatedAt = packChanged ? options.now.toISOString() : previous?.packUpdatedAt ?? options.now.toISOString();
  const galleries = await fetchGallery(
    decisions.map((decision) => ({ slug: slugify(decision.mod.name), gallery: options.links?.get(decision.mod.sha1)?.gallery ?? [] })).filter((item) => item.gallery.length),
    out.publicDir,
  );
  const modsOut = decisions
    .map((decision) => ({
      id: decision.mod.modId,
      slug: slugify(decision.mod.name),
      name: decision.mod.name,
      version: decision.mod.version.includes("${")
        ? (decision.mod.fileName.replace(/\.jar$/, "").match(/[-_](v?\d[\w.+-]*)$/)?.[1] ?? "?")
        : decision.mod.version,
      description: options.links?.get(decision.mod.sha1)?.summary || decision.mod.curseforge?.summary || decision.mod.description,
      descriptionSource: options.links?.get(decision.mod.sha1)?.summary ? options.links?.get(decision.mod.sha1)?.metaSource : decision.mod.description ? "jar" : null,
      wiki: options.links?.get(decision.mod.sha1)?.wiki
        ? { url: options.links?.get(decision.mod.sha1)?.wiki, from: options.links?.get(decision.mod.sha1)?.wikiFrom }
        : null,
      authors: decision.mod.authors,
      license: decision.mod.license,
      icon: iconFor.get(decision.mod.modId) ?? null,
      gallery: galleries.get(slugify(decision.mod.name)) ?? [],
      categories: decision.mod.categories,
      clientSide: decision.mod.clientSide,
      serverSide: decision.mod.serverSide,
      inPack: decision.action === "cdn" || decision.action === "override",
      packAction: decision.action,
      manual: decision.action === "manual",
      manualLink:
        decision.manualLink ||
        (decision.action === "manual" ? options.links?.get(decision.mod.sha1)?.curseforge || options.links?.get(decision.mod.sha1)?.modrinth || "" : ""),
      links: {
        modrinth: options.links?.get(decision.mod.sha1)?.modrinth ?? (decision.mod.modrinth ? `https://modrinth.com/mod/${decision.mod.modrinth.slug}` : null),
        curseforge: decision.mod.curseforge?.url ?? options.links?.get(decision.mod.sha1)?.curseforge ?? null,
      },
      // Where the pack (or the player) gets the file: Modrinth, CurseForge, or the server's jar.
      source: decision.mod.modrinth ? "modrinth" : decision.mod.curseforge ? "curseforge" : "jar",
      reason: decision.reason,
      projectUrl: decision.mod.modrinth ? `https://modrinth.com/mod/${decision.mod.modrinth.slug}` : null,
      fileName: decision.mod.fileName,
      extra: decision.mod.origin === "admin",
    }))
    .sort((a, b) => Number(a.manual) - Number(b.manual) || a.name.localeCompare(b.name));

  const changelog = readJson<{ entries: unknown[] }>(join(out.dataDir, "changelog.json"), { entries: [] });
  if (packChanged) {
    changelog.entries.unshift({
      version,
      date: options.now.toISOString().slice(0, 10),
      added: diff.added,
      removed: diff.removed,
      updated: diff.updated,
      manual: manual.map((decision) => ({
        name: decision.mod.name,
        version: decision.mod.version,
        authors: decision.mod.authors,
        slug: slugify(decision.mod.name),
      })),
    });
  }

  const search = entries.map((entry) => ({
    t: entry.title,
    k: entry.kind,
    m: entry.modName,
    h: `wiki/${entry.kind}/${entry.slug}/`,
    d: entry.description.slice(0, 110),
    i: entry.kind === "mob" ? entry.image?.src ?? null : entry.icon ?? entry.image?.src ?? null,
    r: entry.recipes?.length ? 1 : 0,
    x: entry.wiki ? 1 : 0,
  }));

  writeJson(join(out.dataDir, "pack.json"), {
    name: config.packName,
    summary: packSummary,
    identity: options.identity
      ? {
          name: options.identity.name,
          description: options.identity.description,
          pageUrl: options.identity.pageUrl,
          modrinthUrl: options.identity.modrinthUrl,
          curseforgeUrl: options.identity.curseforgeUrl,
          source: options.identity.source,
          verified: options.identity.verified,
        }
      : null,
    fallbackAddress: config.fallbackAddress ?? null,
    domainResolves: options.dnsResolves ?? null,
    showDnsWarning,
    contentName: options.packMeta?.name ?? null,
    contentSource: options.packMeta?.source ?? null,
    version,
    minecraft: scan.minecraft,
    loader: loaderLabel(scan.loader),
    loaderId: scan.loader,
    loaderVersion: scan.loaderVersion,
    java: javaFor(scan.minecraft, config.javaVersion),
    serverAddress: address,
    voicePort: config.voiceChatPort,
    voiceMod: config.voiceChatMod,
    updatedAt: packUpdatedAt,
    updatedLabel: formatDate(packUpdatedAt),
    downloadUrl,
    packLinks: packLinks(config.downloadLinks, options.identity),
    // Unchanged pack: keep the SHA1 of the published asset (zip timestamps differ between builds).
    mrpackSha1: packChanged ? sha1(mrpack) : readJson<{ mrpackSha1?: string }>(join(out.dataDir, "pack.json"), {}).mrpackSha1 ?? sha1(mrpack),
    modCountInPack: included.length,
    extraCount: merged.added.length,
    manualCount: manual.length,
    theme: theme.applied,
  });
  // "Mods ajoutés": every mod on the server now that the previous pack version did not have (manual installs included).
  const addedPath = join(out.dataDir, "added.json");
  const previousMods = readJson<{ mods: Array<{ slug: string }> }>(join(out.dataDir, "mods.json"), { mods: [] });
  if (packChanged || !existsSync(addedPath)) {
    // Compared by name slug: the same mod can carry a different mod id on another loader (cloth-config vs cloth_config).
    const before = new Set(previousMods.mods.map((mod) => mod.slug));
    const addedNow = previous ? modsOut.filter((mod) => !before.has(mod.slug)) : modsOut;
    writeJson(addedPath, {
      version,
      previousVersion: previous?.packVersion ?? null,
      comparedAt: options.now.toISOString(),
      added: addedNow.map((mod) => mod.slug),
    });
  }
  writeJson(join(out.dataDir, "mods.json"), { mods: modsOut });
  // "Télécharger tous les mods": the file list the visitor's browser zips from Modrinth's CDN.
  const zipManifest = buildZipManifest({
    version,
    minecraft: scan.minecraft,
    loader: scan.loader,
    loaderVersion: scan.loaderVersion,
    decisions,
    packName: config.packName,
  });
  writeJson(join(out.dataDir, "zip-manifest.json"), zipManifest);
  writeJson(join(out.publicDir, "mods-manifest.json"), zipManifest);
  writeJson(join(out.dataDir, "changelog.json"), changelog);
  writeJson(join(out.dataDir, "wiki.json"), { entries });
  if (wikiStats) writeJson(join(out.dataDir, "wiki-stats.json"), { ...wikiStats, generatedAt: new Date().toISOString() });
  writeJson(join(out.dataDir, "search-index.json"), search);
  writeJson(join(out.publicDir, "search-index.json"), search);
  writeJson(join(out.dataDir, "theme.json"), {
    applied: theme.applied,
    needsConfirmation: theme.needsConfirmation,
    selection: theme.selection,
    availableSkins: SKINS,
    detection: scan.detection,
    identity: options.identity ?? null,
    dns: { host: config.serverHost, resolves: options.dnsResolves ?? null, warningShown: showDnsWarning, checkedAt: options.now.toISOString() },
  });
  writeJson(historyPath, history);
  const idle: StatusFile = { state: "idle", message: "", startedAt: null, etaSeconds: null, etaLabel: null };
  writeJson(statusPath, idle);
  writeJson(statePath, {
    packVersion: version,
    packFingerprint: prints.pack,
    siteFingerprint: prints.site,
    appliedTheme: theme.applied,
    minecraft: scan.minecraft,
    loader: scan.loader,
    loaderVersion: scan.loaderVersion,
    mods: Object.fromEntries(included.map((mod) => [mod.id, mod])),
    packUpdatedAt,
  } satisfies StateFile);

  const finished = Date.now();
  const runs = readJson<{ runs: unknown[] }>(join(out.dataDir, "runs.json"), { runs: [] });
  runs.runs.unshift({
    startedAt: options.now.toISOString(),
    finishedAt: new Date(options.now.getTime() + (finished - started)).toISOString(),
    durationMs: finished - started,
    result: packChanged ? "updated" : "site",
    changes: {
      added: diff.added.length,
      removed: diff.removed.length,
      updated: diff.updated.length,
      manual: manual.length,
    },
    download: {
      bytes: 0,
      seconds: 0,
      bytesPerSecond: null,
      note: safe(
        options.sourceKind === "export" || options.sourceKind === "local"
          ? "Read from the local snapshot. Nothing was downloaded from the server. The DatHost speed samples are kept in the ETA history."
          : "Remote bytes are counted when a live source is used.",
      ),
    },
    eta: { seconds: Math.round(eta.seconds), label: formatEta(eta.seconds), basis: safe(eta.basis) },
    errors: [],
    theme: {
      applied: theme.applied,
      needsConfirmation: theme.needsConfirmation,
      detectionAmbiguous: Boolean(scan.detection?.ambiguous),
      dominant: scan.detection?.dominant ?? null,
      selection: theme.selection,
      sharePercent: scan.detection?.sharePercent ?? {},
      scores: scan.detection?.scores ?? {},
      modOnlySharePercent: scan.detection?.identity?.modOnlySharePercent ?? scan.detection?.sharePercent ?? {},
      identity: scan.detection?.identity ?? null,
      identityPage: options.identity ? { name: options.identity.name, url: options.identity.pageUrl, source: options.identity.source, verified: options.identity.verified, notes: options.identity.notes } : null,
      dns: { host: config.serverHost, resolves: options.dnsResolves ?? null, warningShown: showDnsWarning },
    },
  });
  writeJson(join(out.dataDir, "runs.json"), runs);
  const share = Object.entries(scan.detection?.sharePercent ?? {}).sort((a, b) => b[1] - a[1]);
  const notes = [
    `## ${config.packName} ${version}`,
    "",
    `Minecraft ${scan.minecraft} · ${loaderLabel(scan.loader)} ${scan.loaderVersion}${options.packMeta?.name ? ` · pack on the server: ${options.packMeta.name}` : ""}`,
    "",
    ...(diff.added.length ? ["**Added**", ...diff.added.map((m) => `- ${m.name} ${m.version}`), ""] : []),
    ...(diff.removed.length ? ["**Removed**", ...diff.removed.map((m) => `- ${m.name} ${m.version}`), ""] : []),
    ...(diff.updated.length ? ["**Updated**", ...diff.updated.map((m) => `- ${m.name} ${m.from} → ${m.version}`), ""] : []),
    ...(manual.length ? ["**Install by hand** (not redistributable)", ...manual.map((d) => { const cf = d.mod.curseforge?.url ?? options.links?.get(d.mod.sha1)?.curseforge; return `- ${d.mod.name} ${d.mod.version}${cf ? ` · ${cf}` : ""}`; }), ""] : []),
    ...(merged.added.length ? ["**Client-only extras** (added on the admin page, installed on the client only)", ...merged.added.map((m) => `- ${m.name} ${m.version}`), ""] : []),
    `**Site theme:** ${theme.applied} (${theme.selection}${scan.detection?.ambiguous ? ", scores ambiguous" : ""}; top score: ${scan.detection?.dominant ?? "none"})`,
    "",
    `Theme scores: ${share.map(([name, pct]) => `${name} ${pct}%`).join(", ") || "none"}`,
    "",
    ...(scan.detection?.identity
      ? [
          `Mods alone: ${Object.entries(scan.detection.identity.modOnlySharePercent).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, pct]) => `${name} ${pct}%`).join(", ")}. ${scan.detection.identity.reason}`,
          "",
        ]
      : []),
    ...(options.identity
      ? [`Declared pack: ${options.identity.name} (${options.identity.source}${options.identity.verified ? ", verified" : ", not found online"})${options.identity.pageUrl ? ` ${options.identity.pageUrl}` : ""}`, ""]
      : []),
    "",
    `Server: \`${config.serverHost}:${config.serverPort}\`${config.fallbackAddress ? ` (fallback \`${config.fallbackAddress}\`${options.dnsResolves === false ? `; ${config.serverHost} does not resolve yet` : ""})` : ""}`,
    "",
  ];
  writeFileSync(join(out.releaseDir, "release-notes.md"), notes.join("\n"));

  const base = config.basePath.endsWith("/") ? config.basePath : `${config.basePath}/`;
  const origin = config.siteUrl.replace(/\/$/, "");
  const urls = ["", "pack/", "changelog/", "wiki/", ...entries.map((entry) => `wiki/${entry.kind}/${entry.slug}/`)];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((path) => `  <url><loc>${origin}${base}${path}</loc></url>`)
    .join("\n")}\n</urlset>\n`;
  writeFileSync(join(out.publicDir, "sitemap.xml"), sitemap);
  writeFileSync(
    join(out.publicDir, "robots.txt"),
    `User-agent: *\nDisallow: ${base}${config.adminPath}\n`,
  );
  await announceDiscord({
    version,
    added: diff.added.length,
    removed: diff.removed.length,
    updated: diff.updated.length,
  });
  return { changed: true, packChanged, version, action: packChanged ? "updated" : "site" };
}

const THEME_WORDS: Record<string, string> = {
  horror: "horror", chill: "cozy building", pvp: "combat", adventure: "adventure", magic: "magic",
  tech: "tech", christmas: "winter", cosmic: "space",
};

export function javaFor(minecraft: string, fallback: string): string {
  const [major, minor = 0, patch = 0] = minecraft.split(".").map(Number);
  if (major !== 1 || Number.isNaN(minor)) return fallback;
  if (minor > 20 || (minor === 20 && patch >= 5)) return "21";
  if (minor >= 18) return "17";
  if (minor === 17) return "16";
  return "8";
}

export function derivedSummary(scan: ScanResult, modCount: number): string {
  const share = Object.entries(scan.detection?.sharePercent ?? {}).sort((a, b) => b[1] - a[1]).filter(([, pct]) => pct >= 15);
  const vibe = share.slice(0, 2).map(([name]) => THEME_WORDS[name] ?? name);
  return `A friends' ${loaderLabel(scan.loader)} ${scan.minecraft} server with ${modCount} mods${vibe.length ? `, leaning ${vibe.join(" and ")}` : ""}.`;
}

export function assertTheme(theme: string): asserts theme is SkinId | "auto" {
  if (theme !== "auto" && !(SKINS as string[]).includes(theme)) {
    throw new Error(`Unknown theme ${theme}`);
  }
}
