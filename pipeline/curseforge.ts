import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { curseforgeFingerprint } from "./murmur2.ts";
import type { CurseForgeFile, ModRecord } from "./types.ts";

/**
 * CurseForge as a second mod source, through the official Core API (api.curseforge.com) only.
 * It needs an API key (env CURSEFORGE_API_KEY). Without the key nothing here runs and the pack is
 * exactly what it was before. Jars already found on Modrinth are never sent: Modrinth stays the
 * preferred source. Matching is by exact file fingerprint (murmur2), then checked by sha1.
 */
export const MINECRAFT_GAME_ID = 432;
const API = "https://api.curseforge.com";

export type CfApiFile = {
  id: number;
  modId: number;
  isAvailable?: boolean;
  displayName?: string;
  fileName: string;
  fileLength: number;
  downloadUrl?: string | null;
  fileFingerprint?: number;
  hashes?: Array<{ value: string; algo: number }>;
};

export type CfApiMod = {
  id: number;
  name: string;
  slug: string;
  summary?: string;
  links?: { websiteUrl?: string | null };
  logo?: { url?: string | null; thumbnailUrl?: string | null } | null;
  allowModDistribution?: boolean | null;
  isAvailable?: boolean;
  classId?: number;
};

export interface CurseForgeClient {
  /** Exact matches by fingerprint. */
  byFingerprints(fingerprints: number[]): Promise<Map<number, CfApiFile>>;
  mods(ids: number[]): Promise<Map<number, CfApiMod>>;
}

type Fetch = typeof fetch;

export class HttpCurseForge implements CurseForgeClient {
  private readonly key: string;
  private readonly fetchImpl: Fetch;
  constructor(key: string, fetchImpl: Fetch = fetch) {
    this.key = key;
    this.fetchImpl = fetchImpl;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const response = await this.fetchImpl(API + path, {
      method: "POST",
      headers: { "x-api-key": this.key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    // The key is never part of an error message.
    if (!response.ok) throw new Error("CurseForge " + path + " returned HTTP " + response.status);
    return (await response.json()) as T;
  }

  async byFingerprints(fingerprints: number[]): Promise<Map<number, CfApiFile>> {
    const out = new Map<number, CfApiFile>();
    if (!fingerprints.length) return out;
    const result = await this.post<{ data?: { exactMatches?: Array<{ id: number; file: CfApiFile }> } }>(
      "/v1/fingerprints/" + MINECRAFT_GAME_ID,
      { fingerprints },
    );
    for (const match of result.data?.exactMatches ?? []) {
      if (match.file?.fileFingerprint != null) out.set(match.file.fileFingerprint >>> 0, match.file);
    }
    return out;
  }

  async mods(ids: number[]): Promise<Map<number, CfApiMod>> {
    const out = new Map<number, CfApiMod>();
    if (!ids.length) return out;
    const result = await this.post<{ data?: CfApiMod[] }>("/v1/mods", { modIds: ids, filterPcOnly: true });
    for (const mod of result.data ?? []) out.set(mod.id, mod);
    return out;
  }
}

/** Mocked API for tests: fingerprint -> file, mod id -> project. */
export class FixtureCurseForge implements CurseForgeClient {
  calls = 0;
  private readonly files: Map<number, CfApiFile>;
  private readonly projects: Map<number, CfApiMod>;
  private readonly fail: boolean;
  constructor(files: Map<number, CfApiFile>, projects: Map<number, CfApiMod>, fail = false) {
    this.files = files;
    this.projects = projects;
    this.fail = fail;
  }
  async byFingerprints(fingerprints: number[]): Promise<Map<number, CfApiFile>> {
    this.calls++;
    if (this.fail) throw new Error("CurseForge /v1/fingerprints/432 returned HTTP 503");
    return new Map(fingerprints.filter((fp) => this.files.has(fp)).map((fp) => [fp, this.files.get(fp)!]));
  }
  async mods(ids: number[]): Promise<Map<number, CfApiMod>> {
    this.calls++;
    if (this.fail) throw new Error("CurseForge /v1/mods returned HTTP 503");
    return new Map(ids.filter((id) => this.projects.has(id)).map((id) => [id, this.projects.get(id)!]));
  }
}

/** Official CDN host that answers browser downloads with Access-Control-Allow-Origin: *. */
export function mediafilezUrl(fileId: number, fileName: string): string {
  return "https://mediafilez.forgecdn.net/files/" + Math.floor(fileId / 1000) + "/" + (fileId % 1000) + "/" + encodeURIComponent(fileName);
}

const CDN_HOSTS = new Set(["edge.forgecdn.net", "mediafilez.forgecdn.net"]);

/** Only official forgecdn https URLs are kept. */
export function officialCdnUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && CDN_HOSTS.has(parsed.hostname) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function toCurseForgeFile(file: CfApiFile, project: CfApiMod): CurseForgeFile {
  const hash = (algo: number) => file.hashes?.find((h) => h.algo === algo)?.value?.toLowerCase() ?? null;
  const available = file.isAvailable !== false && project.isAvailable !== false;
  // allowModDistribution false (or a null downloadUrl) means the author does not allow third-party downloads.
  const distribution = project.allowModDistribution !== false && Boolean(file.downloadUrl);
  const official = officialCdnUrl(file.downloadUrl);
  return {
    projectId: project.id,
    fileId: file.id,
    name: project.name,
    slug: project.slug,
    url: project.links?.websiteUrl || "https://www.curseforge.com/minecraft/mc-mods/" + project.slug,
    fileName: file.fileName,
    size: file.fileLength,
    sha1: hash(1),
    md5: hash(2),
    allowDistribution: distribution && Boolean(official),
    available,
    downloads: distribution && official ? [...new Set([mediafilezUrl(file.id, file.fileName), official])] : [],
    summary: project.summary?.trim() || null,
    iconUrl: project.logo?.thumbnailUrl || project.logo?.url || null,
  };
}

/** Cache by jar sha1. A jar's CurseForge file never changes, so a hit is kept; a miss is retried after missTtlHours. */
export type CfCache = { v: 1; bySha1: Record<string, { file: CurseForgeFile | null; checkedAt: string }> };

export function readCfCache(path: string): CfCache {
  if (!existsSync(path)) return { v: 1, bySha1: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as CfCache;
    return parsed?.v === 1 && parsed.bySha1 ? parsed : { v: 1, bySha1: {} };
  } catch {
    return { v: 1, bySha1: {} };
  }
}

export function writeCfCache(path: string, cache: CfCache): void {
  const sorted = Object.fromEntries(Object.entries(cache.bySha1).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(path, JSON.stringify({ v: 1, bySha1: sorted }, null, 2) + "\n");
}

export type CfResolveReport = {
  ran: boolean;
  reason: string;
  asked: number;
  resolved: Array<{ name: string; fileName: string; allowDistribution: boolean }>;
  unresolved: string[];
};

/**
 * Attach CurseForge data to server jars that Modrinth did not identify (mod.curseforge).
 * No client: skipped, nothing is attached (today's behaviour). API error: cached results are
 * still used, so one failed call cannot drop a mod from the pack and start a release.
 */
export async function resolveCurseForge(input: {
  mods: ModRecord[];
  client: CurseForgeClient | null;
  cache: CfCache;
  now: Date;
  missTtlHours?: number;
  log?: (line: string) => void;
}): Promise<CfResolveReport> {
  const log = input.log ?? (() => {});
  const report: CfResolveReport = { ran: false, reason: "", asked: 0, resolved: [], unresolved: [] };
  if (!input.client) {
    report.reason = "CURSEFORGE_API_KEY is not set: CurseForge step skipped.";
    log(report.reason);
    return report;
  }
  report.ran = true;
  const ttl = (input.missTtlHours ?? 24) * 3600_000;
  const candidates = input.mods.filter((mod) => !mod.modrinth && mod.origin !== "admin");
  const ask: Array<{ mod: ModRecord; fp: number }> = [];
  for (const mod of candidates) {
    const cached = input.cache.bySha1[mod.sha1];
    const fresh = cached && (cached.file || input.now.getTime() - Date.parse(cached.checkedAt) < ttl);
    if (fresh) continue;
    if (!mod.bytes) continue;
    ask.push({ mod, fp: curseforgeFingerprint(mod.bytes) });
  }
  report.asked = ask.length;
  if (ask.length) {
    try {
      const files = await input.client.byFingerprints(ask.map((item) => item.fp));
      const projects = await input.client.mods([...new Set([...files.values()].map((file) => file.modId))]);
      for (const { mod, fp } of ask) {
        const file = files.get(fp);
        const project = file ? projects.get(file.modId) : undefined;
        let found: CurseForgeFile | null = null;
        if (file && project && project.classId !== undefined && project.classId !== 6) {
          log("CurseForge: " + mod.fileName + " matched a non-mod project, ignored.");
        } else if (file && project) {
          found = toCurseForgeFile(file, project);
          // Exact file check: same sha1 (when CurseForge has it) and same size.
          if ((found.sha1 && found.sha1 !== mod.sha1) || (found.size && found.size !== mod.size)) {
            log("CurseForge: " + mod.fileName + " fingerprint matched but sha1/size differ, ignored.");
            found = null;
          }
        }
        input.cache.bySha1[mod.sha1] = { file: found, checkedAt: input.now.toISOString() };
      }
    } catch (error) {
      report.reason = "CurseForge API error, cached results used: " + (error instanceof Error ? error.message : String(error));
      log(report.reason);
    }
  }
  for (const mod of candidates) {
    const file = input.cache.bySha1[mod.sha1]?.file ?? null;
    if (file) {
      mod.curseforge = file;
      report.resolved.push({ name: mod.name, fileName: mod.fileName, allowDistribution: file.allowDistribution && file.available });
    } else report.unresolved.push(mod.name);
  }
  if (!report.reason) report.reason = "CurseForge: " + report.resolved.length + " of " + candidates.length + " non-Modrinth jars identified.";
  log(report.reason);
  return report;
}
