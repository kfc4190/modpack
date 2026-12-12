import type { Decision } from "./types.ts";

/**
 * Manifest of the "download all mods" zip. The zip itself is built in the visitor's browser
 * from Modrinth's CDN (cdn.modrinth.com sends Access-Control-Allow-Origin: *), so this site
 * never hosts or redistributes a jar. Only mods that the pack already references by CDN URL
 * (action "cdn": found on Modrinth by hash) are listed. CurseForge files are in curseforgeFiles.
 */
export type ZipManifestFile = {
  name: string;
  modName: string;
  /** True for a client-side extra added on the admin page. */
  extra?: boolean;
  url: string;
  sha1: string;
  sha512: string;
  size: number;
};

export type ZipManifest = {
  formatVersion: 1;
  packVersion: string;
  packName: string;
  zipName: string;
  /** Client-side extras from the admin page (counted in included). */
  extras: number;
  minecraft: string;
  loader: string;
  loaderVersion: string;
  /** Every mod on the server. */
  total: number;
  /** Mods the zip can fetch from Modrinth. */
  included: number;
  /**
   * Mods the .mrpack takes from CurseForge's CDN. Not in the browser zip: edge/mediafilez.forgecdn.net
   * do not reliably send Access-Control-Allow-Origin (CloudFront caches responses without it), and we
   * never proxy jars. The site lists them with a direct link to the file on CurseForge.
   */
  curseforgeFiles: Array<{ name: string; modName: string; page: string; filePage: string; size: number }>;
  /** Server-only mods: useless in a player's mods folder, left out on purpose. */
  serverOnly: number;
  /** Everything else that is not on Modrinth: bundled in the .mrpack when the license allows, otherwise installed by hand. */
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

/** "Custom Modpack" + "3.4.55" -> "Custom-Modpack-mods-3.4.55.zip". */
export function zipName(version: string, packName = "Modpack"): string {
  const stem = packName.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.+-]+/g, "-").replace(/^[-.]+|-+$/g, "") || "Modpack";
  return `${stem}-mods-${version.replace(/[^\w.+-]+/g, "_")}.zip`;
}

export function buildZipManifest(input: {
  version: string;
  minecraft: string;
  loader: string;
  loaderVersion: string;
  decisions: Decision[];
  packName?: string;
}): ZipManifest {
  const files: ZipManifestFile[] = [];
  const curseforgeFiles: ZipManifest["curseforgeFiles"] = [];
  const seen = new Set<string>();
  let serverOnly = 0;
  let notOnModrinth = 0;
  let excluded = 0;
  for (const decision of input.decisions) {
    const mr = decision.mod.modrinth?.downloadUrl;
    const url = mr?.startsWith("https://cdn.modrinth.com/") ? mr : undefined;
    const cf = decision.mod.curseforge;
    if (decision.action === "cdn" && !url && cf?.allowDistribution) {
      // In the .mrpack (forgecdn URL), but forgecdn does not reliably send CORS headers: listed with a link instead.
      curseforgeFiles.push({ name: safeName(decision.mod.fileName), modName: decision.mod.name, page: cf.url, filePage: cf.url.replace(/\/$/, "") + "/files/" + cf.fileId, size: decision.mod.size });
      notOnModrinth++;
    } else if (decision.action === "cdn" && url) {
      const name = safeName(decision.mod.fileName);
      if (!name.endsWith(".jar") || seen.has(name)) continue;
      seen.add(name);
      files.push({
        name,
        modName: decision.mod.name,
        ...(decision.mod.origin === "admin" ? { extra: true } : {}),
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
    packName: input.packName ?? "Modpack",
    zipName: zipName(input.version, input.packName),
    extras: files.filter((file) => file.extra).length,
    minecraft: input.minecraft,
    loader: input.loader,
    loaderVersion: input.loaderVersion,
    total: input.decisions.length,
    included: files.length,
    curseforgeFiles: curseforgeFiles.sort((a, b) => a.name.localeCompare(b.name)),
    serverOnly,
    notOnModrinth,
    excluded,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    files,
  };
}
