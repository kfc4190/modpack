import { existsSync, readFileSync } from "node:fs";
import type { ModRecord, Side } from "./types.ts";

/**
 * Client-side mods added by the owner on the hidden admin page (admin/extra-mods.json).
 * The pipeline only ever READS that file: it never writes, rewrites or deletes it, so the
 * 5-minute sync cannot wipe the list. Every file is referenced by its Modrinth CDN URL and
 * checked by hash in the launcher (mrpack) or the visitor's browser (zip); nothing is hosted here.
 */
export type ExtraMod = {
  slug: string;
  name: string;
  projectId?: string;
  versionId: string;
  versionNumber?: string;
  fileName: string;
  url: string;
  sha1: string;
  sha512: string;
  size: number;
  env: { client: Side; server: Side };
  pinned?: boolean;
  addedAt?: string;
};

export type ExtrasFile = { formatVersion: 1; mods: ExtraMod[] };

export const EXTRAS_PATH = "admin/extra-mods.json";

const SIDES = new Set(["required", "optional", "unsupported"]);

/** Why an entry cannot be used, or null when it is fine. */
export function invalidExtra(mod: Partial<ExtraMod> | null | undefined): string | null {
  if (!mod || typeof mod !== "object") return "not an object";
  if (!mod.slug || !/^[\w.-]+$/.test(mod.slug)) return "bad slug";
  if (!mod.versionId) return "missing versionId";
  if (!mod.fileName || !/^[^\\/:*?"<>|]+\.jar$/.test(mod.fileName) || mod.fileName.startsWith(".")) return "bad fileName";
  if (!mod.url || !mod.url.startsWith("https://cdn.modrinth.com/")) return "url must be on cdn.modrinth.com";
  if (!mod.sha1 || !/^[a-f0-9]{40}$/.test(mod.sha1)) return "bad sha1";
  if (!mod.sha512 || !/^[a-f0-9]{128}$/.test(mod.sha512)) return "bad sha512";
  if (!Number.isFinite(mod.size) || (mod.size as number) <= 0) return "bad size";
  if (!mod.env || !SIDES.has(mod.env.client) || !SIDES.has(mod.env.server)) return "bad env";
  if (mod.env.client === "unsupported") return "a client-side extra cannot be client: unsupported";
  return null;
}

/** Read the owner's list. Missing file: no extras. Bad entries are skipped and reported, never "fixed" on disk. */
export function loadExtras(path: string): { mods: ExtraMod[]; warnings: string[] } {
  if (!existsSync(path)) return { mods: [], warnings: [] };
  let parsed: Partial<ExtrasFile>;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ExtrasFile>;
  } catch (error) {
    return { mods: [], warnings: ["admin/extra-mods.json is not valid JSON: " + (error instanceof Error ? error.message : String(error))] };
  }
  const warnings: string[] = [];
  const mods: ExtraMod[] = [];
  const seen = new Set<string>();
  for (const mod of Array.isArray(parsed.mods) ? parsed.mods : []) {
    const why = invalidExtra(mod);
    if (why) {
      warnings.push("Skipped extra mod " + String((mod as ExtraMod | undefined)?.slug ?? "?") + ": " + why + ".");
      continue;
    }
    if (seen.has(mod.slug)) continue;
    seen.add(mod.slug);
    mods.push(mod);
  }
  return { mods, warnings };
}

/** The pack's view of an admin extra. modId is the Modrinth slug, origin "admin". */
export function extraToRecord(mod: ExtraMod): ModRecord {
  return {
    fileName: mod.fileName,
    modId: mod.slug,
    name: mod.name || mod.slug,
    version: mod.versionNumber || mod.versionId,
    sha1: mod.sha1,
    sha512: mod.sha512,
    size: mod.size,
    description: "",
    authors: [],
    license: null,
    categories: [],
    clientSide: mod.env.client,
    serverSide: mod.env.server,
    jarEnvironment: null,
    modrinth: { projectId: mod.projectId ?? "", slug: mod.slug, versionId: mod.versionId, downloadUrl: mod.url },
    iconPath: null,
    source: "modrinth",
    origin: "admin",
  };
}

/**
 * Server mods first, then the owner's extras. A mod that is both on the server and in the
 * extras (same Modrinth project, same slug or mod id, or the same jar) keeps the server version.
 */
export function mergeExtras(serverMods: ModRecord[], extras: ExtraMod[]): { mods: ModRecord[]; added: ModRecord[]; duplicates: string[] } {
  const keys = new Set<string>();
  for (const mod of serverMods) {
    keys.add("id:" + mod.modId.toLowerCase());
    keys.add("file:" + mod.fileName.toLowerCase());
    keys.add("sha1:" + mod.sha1);
    if (mod.modrinth?.projectId) keys.add("pid:" + mod.modrinth.projectId);
    if (mod.modrinth?.slug) keys.add("id:" + mod.modrinth.slug.toLowerCase());
  }
  const added: ModRecord[] = [];
  const duplicates: string[] = [];
  for (const extra of extras) {
    const hit =
      keys.has("id:" + extra.slug.toLowerCase()) ||
      keys.has("file:" + extra.fileName.toLowerCase()) ||
      keys.has("sha1:" + extra.sha1) ||
      Boolean(extra.projectId && keys.has("pid:" + extra.projectId));
    if (hit) {
      duplicates.push(extra.slug);
      continue;
    }
    const record = extraToRecord(extra);
    added.push(record);
    keys.add("id:" + extra.slug.toLowerCase());
    keys.add("file:" + extra.fileName.toLowerCase());
    keys.add("sha1:" + extra.sha1);
  }
  return { mods: [...serverMods, ...added], added, duplicates };
}
