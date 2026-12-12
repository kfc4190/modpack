import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadClientMods } from "./client-mods.ts";
import { EXTRAS_PATH, loadExtras, mergeExtras } from "./extras.ts";
import { DatHostClient } from "./dathost.ts";
import { HttpCurseForge, readCfCache, resolveCurseForge, writeCfCache } from "./curseforge.ts";
import { connectFtp, downloadToBuffer, listTree } from "./ftp.ts";
import { HttpModrinth } from "./modrinth.ts";
import { jarAssets } from "./jarassets.ts";
import { readPackMeta, type PackMeta } from "./packmeta.ts";
import { applyIdentity, scoreThemes } from "./theme.ts";
import { resolveIdentity, type Identity } from "./identity.ts";
import { domainResolves } from "./dns.ts";
import { fetchIcons, readLinkCache, resolveLinks, writeLinkCache, type ModLinks } from "./links.ts";
import { jarAssets as jarAssetsForIcons } from "./jarassets.ts";
import { slugify } from "./util.ts";
import { redact, secretsFromEnv } from "./redact.ts";
import { runPipeline, type Phase, type RunResult } from "./run.ts";
import { loadExport, scanLocal, scanRemote } from "./scan.ts";
import { connectSsh, scanSsh } from "./ssh.ts";
import type { SiteConfig } from "./types.ts";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

function output(key: string, value: string): void {
  console.error(`${key}=${value}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

function recordError(dataDir: string, message: string, now: Date): void {
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, "runs.json");
  const runs = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { runs: Array<Record<string, unknown>> }) : { runs: [] };
  const last = runs.runs[0];
  const lastError = Array.isArray(last?.errors) ? String(last.errors[0] ?? "") : "";
  if (last?.result === "error" && lastError === message) return;
  runs.runs.unshift({
    startedAt: now.toISOString(),
    finishedAt: now.toISOString(),
    durationMs: 0,
    result: "error",
    changes: { added: 0, removed: 0, updated: 0, manual: 0 },
    download: { bytes: 0, seconds: 0, bytesPerSecond: null, note: "Failed before a measured download." },
    errors: [message],
    theme: { needsConfirmation: false },
  });
  writeFileSync(path, `${JSON.stringify(runs, null, 2)}\n`);
  const statusPath = join(dataDir, "status.json");
  writeFileSync(
    statusPath,
    `${JSON.stringify({ state: "idle", message: "", startedAt: null, etaSeconds: null, etaLabel: null }, null, 2)}\n`,
  );
}

async function evaluate(dryRun: boolean): Promise<RunResult> {
  const root = resolve(arg("root") ?? process.cwd());
  const config = JSON.parse(readFileSync(join(root, "site.config.json"), "utf8")) as SiteConfig;
  const phase = (arg("phase") ?? "all") as Phase;
  const now = new Date(arg("now") ?? Date.now());
  const mode = arg("source") ?? process.env.MC_SOURCE ?? config.source.mode;
  const secrets = secretsFromEnv();
  const modrinth = new HttpModrinth();
  let exportDir: string | undefined;
  let packMeta: PackMeta = { name: null, summary: null, source: null };
  let scan;
  if (mode === "export") {
    exportDir = resolve(root, config.source.exportDir);
    scan = loadExport(exportDir);
  } else if (mode === "local") {
    const localPath = arg("local-path") ?? process.env.MC_LOCAL_PATH ?? config.source.localPath;
    if (!localPath) throw new Error("Local source needs --local-path, MC_LOCAL_PATH, or source.localPath.");
    scan = await scanLocal(resolve(localPath), modrinth);
  } else if (mode === "dathost") {
    if (!secrets.email || !secrets.password || !secrets.serverId) {
      throw new Error("DatHost source needs DATHOST_EMAIL, DATHOST_PASSWORD, and DATHOST_SERVER_ID.");
    }
    const client = new DatHostClient({
      email: secrets.email,
      password: secrets.password,
      serverId: secrets.serverId,
    });
    scan = await scanRemote(client, modrinth);
    packMeta = await readPackMeta(client);
  } else if (mode === "ssh") {
    if (!process.env.MC_SSH_HOST || !process.env.MC_SSH_USER || !process.env.MC_SERVER_DIR) {
      throw new Error("SSH source needs MC_SSH_HOST, MC_SSH_USER, MC_SERVER_DIR, and MC_SSH_KEY or MC_SSH_PASSWORD.");
    }
    const remote = await connectSsh({
      host: process.env.MC_SSH_HOST,
      port: Number(process.env.MC_SSH_PORT || 22),
      username: process.env.MC_SSH_USER,
      privateKey: process.env.MC_SSH_KEY,
      password: process.env.MC_SSH_PASSWORD,
    });
    try {
      scan = await scanSsh(remote, process.env.MC_SERVER_DIR, modrinth, join(root, ".cache"));
    } finally {
      remote.end();
    }
  } else if (mode === "ftp") {
    if (!process.env.MC_FTP_HOST || !process.env.MC_FTP_USER || !process.env.MC_FTP_PASSWORD) {
      throw new Error("FTP source needs MC_FTP_HOST, MC_FTP_USER, and MC_FTP_PASSWORD.");
    }
    const ftp = await connectFtp({
      host: process.env.MC_FTP_HOST,
      port: Number(process.env.MC_FTP_PORT || 21),
      user: process.env.MC_FTP_USER,
      password: process.env.MC_FTP_PASSWORD,
    });
    try {
      const prefix = (process.env.MC_SERVER_DIR ?? "").replace(/\/+$/, "");
      const pathFor = (path: string) => (prefix ? `${prefix}/${path}` : path);
      scan = await scanRemote(
        {
          list: (path, depth) => listTree(ftp, pathFor(path), depth ?? 2),
          download: (path) => downloadToBuffer(ftp, path.startsWith(prefix) ? path : pathFor(path)),
        },
        modrinth,
      );
    } finally {
      ftp.close();
    }
  } else {
    throw new Error(`Unknown source "${mode}". Use export, local, dathost, ssh, or ftp.`);
  }
  if (!scan) throw new Error("No scan result.");
  const extra = await loadClientMods(config, root, modrinth, new Set(scan.mods.map((mod) => mod.modId)));
  scan.mods.push(...extra);
  if (!scan.detection) {
    // Live sources: score the theme from the mods themselves, their in-game text, and any pack metadata. No hint.
    const langText = scan.mods
      .map((mod) => (mod.bytes ? Object.entries(jarAssets(mod.bytes, scan.minecraft).lang).filter(([key]) => /^(item|block|entity|skill|subtitles)\./.test(key)).map(([, value]) => value).join(" ").slice(0, 6000) : ""))
      .join("\n");
    scan.detection = scoreThemes({
      mods: scan.mods.map((mod) => ({
        name: mod.name,
        description: mod.description,
        categories: mod.categories,
        weight: mod.categories.includes("library") ? 0.25 : 1,
      })),
      extraText: [packMeta.name, packMeta.summary, langText].filter(Boolean).join("\n"),
    });
    scan.detection.method += packMeta.source ? ` Pack metadata from ${packMeta.source}.` : " No pack metadata file on the server.";
  }
  // Declared identity: the creator's pack name and description, looked up online (cached for a day).
  let identity: Identity | null = null;
  const declared = config.identity?.name || packMeta.name;
  if (declared && mode !== "export") {
    identity = await resolveIdentity({ ...config.identity, name: declared }, now, join(root, "src", "data", "identity.json"));
    if (scan.detection) {
      scan.detection = applyIdentity(scan.detection, `${identity.name}. ${identity.description}`);
      if (scan.detection.identity) scan.detection.identity.reason += ` Source: ${identity.source}${identity.pageUrl ? ` (${identity.pageUrl})` : ""}.`;
    }
  }
  // CurseForge for jars Modrinth does not know (official API, needs CURSEFORGE_API_KEY; skipped without it).
  const cfKey = process.env.CURSEFORGE_API_KEY?.trim();
  if (mode !== "export") {
    const cfCachePath = join(root, "src", "data", "curseforge.json");
    const cfCache = readCfCache(cfCachePath);
    await resolveCurseForge({ mods: scan.mods, client: cfKey ? new HttpCurseForge(cfKey) : null, cache: cfCache, now, log: (line) => console.error(redact(line, secrets)) });
    if (cfKey) writeCfCache(cfCachePath, cfCache);
  } else console.error("CurseForge step skipped for the offline snapshot.");
  // Owner's client-side extras (hidden admin page). Read only: the pipeline never writes admin/extra-mods.json.
  const extras = loadExtras(join(root, EXTRAS_PATH));
  for (const warning of extras.warnings) console.error(warning);
  const withExtras = mergeExtras(scan.mods, extras.mods).mods;
  // Domain check for the warning banner. Skipped for the offline snapshot.
  const dnsResolves = mode === "export" ? null : await domainResolves(config.serverHost);
  const linkCachePath = join(root, "src", "data", "links.json");
  const linkCache = readLinkCache(linkCachePath);
  const linkInputs = withExtras.map((mod) => ({
    sha1: mod.sha1,
    fileName: mod.fileName,
    name: mod.name,
    modId: mod.modId,
    modrinthSlug: mod.modrinth?.slug ?? null,
  }));
  let links: Map<string, ModLinks>;
  if (mode === "export") {
    links = new Map(linkInputs.filter((input) => linkCache.bySha1[input.sha1]).map((input) => [input.sha1, linkCache.bySha1[input.sha1]!]));
  } else {
    links = await resolveLinks(linkInputs, linkCache, now, fetch, config.curseforgeProjectIds ?? {});
    writeLinkCache(linkCachePath, linkCache);
    await fetchIcons(
      withExtras.map((mod) => ({
        name: mod.name,
        slug: slugify(mod.name),
        hasIcon: Boolean(mod.bytes && jarAssetsForIcons(mod.bytes, scan.minecraft).icon),
        iconUrl: links.get(mod.sha1)?.iconUrl ?? null,
      })),
      join(root, "public"),
    );
  }
  const result = await runPipeline({
    links,
    packMeta,
    identity,
    dnsResolves,
    extras: extras.mods,
    config,
    scan,
    exportDir,
    out: {
      dataDir: join(root, "src", "data"),
      publicDir: join(root, "public"),
      releaseDir: join(root, "release"),
    },
    now,
    phase,
    dryRun,
    sourceKind: mode,
    secrets,
  });
  return result;
}

/**
 * The detect phase decides whether anything is released and whether the updating banner is
 * committed. A change is only reported after a second, independent scan (a pause apart) agrees,
 * so one flaky listing can never publish a banner or a release. The banner state file is only
 * written by the confirming scan.
 */
async function main(): Promise<void> {
  const phase = (arg("phase") ?? "all") as Phase;
  let result: RunResult;
  if (phase === "detect") {
    result = await evaluate(true);
    if (result.changed && process.env.FORCE_SITE !== "true") {
      const pause = Number(process.env.CONFIRM_PAUSE_MS ?? 20000);
      console.error("A change was seen. Scanning again in " + Math.round(pause / 1000) + "s to confirm before anything is published.");
      await new Promise((resolve) => setTimeout(resolve, pause));
      result = await evaluate(false);
      if (!result.changed) console.error("The second scan found no change: the first result was transient.");
    } else if (result.changed) {
      result = await evaluate(false);
    }
  } else {
    result = await evaluate(false);
  }
  output("changed", result.changed ? "true" : "false");
  output("pack_changed", result.packChanged ? "true" : "false");
  output("version", result.version ?? "");
  output("action", result.action);
  if (!result.changed) console.error("No changes detected.");
  else console.error("Action " + result.action + ", pack " + (result.version ?? "") + ".");
}

const now = new Date();
main().catch((error: unknown) => {
  const message = redact(error instanceof Error ? error.message : String(error), secretsFromEnv());
  console.error(message);
  try {
    const root = resolve(arg("root") ?? process.cwd());
    recordError(join(root, "src", "data"), message, now);
  } catch {
    /* nothing else to write */
  }
  process.exit(1);
});
