import type { Decision } from "./types.ts";

/**
 * Manifest of the "download all mods" zip. The zip itself is built in the visitor's browser
 * from Modrinth's CDN (cdn.modrinth.com sends Access-Control-Allow-Origin: *), so this site
 * never hosts or redistributes a jar. Only mods that the pack already references by CDN URL
 * (action "cdn": found on Modrinth by hash) are listed.
 */
export type ZipManifestFile = {
  name: string;
  modName: string;
  url: string;
  sha1: string;
  sha512: string;
  size: number;
};

export type ZipManifest = {
  formatVersion: 1;
  packVersion: string;
  zipName: string;
  minecraft: string;
  loader: string;
  loaderVersion: string;
  /** Every mod on the server. */
  total: number;
  /** Mods the zip can fetch from Modrinth. */
  included: number;
  /** Server-only mods: useless in a player's mods folder, left out on purpose. */
  serverOnly: number;
  /** Everything else that is not on Modrinth or not redistributable: found in the full pack pages. */
  notOnModrinth: number;
  /** Mods listed in excludeMods. */
  excluded: number;
  totalBytes: number;
  files: ZipManifestFile[];
};

function safeName(name: string): string {
  // Flat jars for the mods folder: no directories, no traversal.
  const base = name.replaceAll("\\", "/").split("/").pop() ?? "";
  return base.replace(/[\u0000-\u001f:*?"<>|]+/g, "_").replace(/^\.+/, "_");
}

export function zipName(version: string): string {
  return `Modpack-mods-${version.replace(/[^\w.+-]+/g, "_")}.zip`;
}

export function buildZipManifest(input: {
  version: string;
  minecraft: string;
  loader: string;
  loaderVersion: string;
  decisions: Decision[];
}): ZipManifest {
  const files: ZipManifestFile[] = [];
  const seen = new Set<string>();
  let serverOnly = 0;
  let notOnModrinth = 0;
  let excluded = 0;
  for (const decision of input.decisions) {
    const url = decision.mod.modrinth?.downloadUrl;
    if (decision.action === "cdn" && url?.startsWith("https://cdn.modrinth.com/")) {
      const name = safeName(decision.mod.fileName);
      if (!name.endsWith(".jar") || seen.has(name)) continue;
      seen.add(name);
      files.push({
        name,
        modName: decision.mod.name,
        url,
        sha1: decision.mod.sha1,
        sha512: decision.mod.sha512,
        size: decision.mod.size,
      });
    } else if (decision.action === "exclude-server") serverOnly++;
    else if (decision.action === "exclude-config") excluded++;
    else notOnModrinth++;
  }
  files.sort((a, b) => a.name.localeCompare(b.name));
  return {
    formatVersion: 1,
    packVersion: input.version,
    zipName: zipName(input.version),
    minecraft: input.minecraft,
    loader: input.loader,
    loaderVersion: input.loaderVersion,
    total: input.decisions.length,
    included: files.length,
    serverOnly,
    notOnModrinth,
    excluded,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    files,
  };
}
