import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import type { ConfigFile, Decision, LoaderName, Side } from "./types.ts";

const LOADER_KEY: Record<LoaderName, string> = {
  fabric: "fabric-loader",
  quilt: "quilt-loader",
  forge: "forge",
  neoforge: "neoforge",
};

function side(value: Side): "required" | "optional" | "unsupported" {
  if (value === "required" || value === "optional" || value === "unsupported") return value;
  return "optional";
}

export type MrpackFile = {
  path: string;
  hashes: { sha1: string; sha512: string };
  env: { client: string; server: string };
  downloads: string[];
  fileSize: number;
};

export type MrpackIndex = {
  formatVersion: 1;
  game: "minecraft";
  versionId: string;
  name: string;
  summary?: string;
  files: MrpackFile[];
  dependencies: Record<string, string>;
};

export function buildIndex(input: {
  name: string;
  summary: string;
  version: string;
  minecraft: string;
  loader: LoaderName;
  loaderVersion: string;
  decisions: Decision[];
}): MrpackIndex {
  const files: MrpackFile[] = [];
  for (const decision of input.decisions) {
    if (decision.action !== "cdn") continue;
    // Modrinth first. A CurseForge file is referenced by its official forgecdn URLs (never bundled):
    // Prism Launcher, the Modrinth App and ATLauncher download any https URL in "downloads" and check the hash.
    const downloads = decision.mod.modrinth?.downloadUrl
      ? [decision.mod.modrinth.downloadUrl]
      : decision.mod.curseforge?.allowDistribution
        ? decision.mod.curseforge.downloads
        : [];
    if (!downloads.length) continue;
    files.push({
      path: `mods/${decision.mod.fileName}`,
      hashes: { sha1: decision.mod.sha1, sha512: decision.mod.sha512 },
      env: { client: side(decision.mod.clientSide), server: side(decision.mod.serverSide) },
      downloads,
      fileSize: decision.mod.size,
    });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return {
    formatVersion: 1,
    game: "minecraft",
    versionId: input.version,
    name: input.name,
    summary: input.summary,
    files,
    dependencies: {
      minecraft: input.minecraft,
      [LOADER_KEY[input.loader]]: input.loaderVersion,
    },
  };
}

export function buildMrpack(input: {
  index: MrpackIndex;
  overrides: Array<{ path: string; bytes: Uint8Array }>;
}): Buffer {
  const entries: Record<string, Uint8Array> = {
    "modrinth.index.json": strToU8(JSON.stringify(input.index, null, 2) + "\n"),
  };
  for (const file of input.overrides) {
    const path = file.path.replaceAll("\\", "/").replace(/^\/+/, "");
    if (path.includes("..") || path.startsWith("/")) {
      throw new Error(`Unsafe override path: ${file.path}`);
    }
    entries[`overrides/${path}`] = file.bytes;
  }
  return Buffer.from(zipSync(entries, { level: 6 }));
}

export function overrideFiles(input: {
  decisions: Decision[];
  configs: ConfigFile[];
}): Array<{ path: string; bytes: Uint8Array }> {
  const files: Array<{ path: string; bytes: Uint8Array }> = [];
  for (const decision of input.decisions) {
    if (decision.action !== "override") continue;
    if (!decision.mod.bytes) {
      throw new Error(
        `Allowlisted mod ${decision.mod.name} has no jar bytes to place in overrides. Refusing to invent a file.`,
      );
    }
    files.push({ path: `mods/${decision.mod.fileName}`, bytes: decision.mod.bytes });
  }
  for (const config of input.configs) {
    const path = config.path.replaceAll("\\", "/").replace(/^\/+/, "");
    files.push({ path, bytes: config.bytes });
  }
  return files;
}

export function readMrpack(buf: Uint8Array): { index: MrpackIndex; names: string[] } {
  const files = unzipSync(buf);
  const raw = files["modrinth.index.json"];
  if (!raw) throw new Error("mrpack is missing modrinth.index.json");
  const index = JSON.parse(strFromU8(raw)) as MrpackIndex;
  return { index, names: Object.keys(files).sort() };
}

export function assertValidIndex(index: MrpackIndex): void {
  if (index.formatVersion !== 1) throw new Error("formatVersion must be 1");
  if (index.game !== "minecraft") throw new Error("game must be minecraft");
  if (!index.versionId || !index.name) throw new Error("versionId and name are required");
  if (!index.dependencies.minecraft) throw new Error("dependencies.minecraft is required");
  const loaderKeys = ["fabric-loader", "quilt-loader", "forge", "neoforge"];
  if (!loaderKeys.some((key) => index.dependencies[key])) {
    throw new Error("dependencies need a loader");
  }
  for (const file of index.files) {
    if (!file.path.startsWith("mods/") || file.path.includes("..")) throw new Error(`Bad path ${file.path}`);
    if (!/^[a-f0-9]{40}$/.test(file.hashes.sha1)) throw new Error(`Bad sha1 for ${file.path}`);
    if (!/^[a-f0-9]{128}$/.test(file.hashes.sha512)) throw new Error(`Bad sha512 for ${file.path}`);
    if (!file.downloads.length || file.downloads.some((url) => !url.startsWith("https://"))) {
      throw new Error(`Bad downloads for ${file.path}`);
    }
    for (const value of [file.env.client, file.env.server]) {
      if (value !== "required" && value !== "optional" && value !== "unsupported") {
        throw new Error(`Bad env for ${file.path}`);
      }
    }
    if (!Number.isFinite(file.fileSize) || file.fileSize < 0) throw new Error(`Bad fileSize for ${file.path}`);
  }
}
