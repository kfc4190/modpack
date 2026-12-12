import type { Decision } from "./types.ts";

/**
 * Manifest of the "download all mods" zip. The zip itself is built in the visitor's browser
 * from Modrinth's CDN (cdn.modrinth.com sends Access-Control-Allow-Origin: *), so this site
 * never hosts or redistributes a jar. Only mods that the pack already references by CDN URL
 * (action "cdn": found on Modrinth by hash, or on CurseForge with third-party downloads allowed,
 * fetched from mediafilez.forgecdn.net which also sends Access-Control-Allow-Origin: *) are listed.
 */
export type ZipManifestFile = {
  name: string;
  modName: string;
  /** "curseforge" for a file fetched from forgecdn (absent: Modrinth). */
  source?: "curseforge";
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
  /** Mods the zip can fetch from Modrinth or CurseForge. */
  included: number;
  /** Of included, files fetched from CurseForge's CDN. */
  fromCurseForge: number;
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
  const seen = new Set<string>();
  let serverOnly = 0;
  let notOnModrinth = 0;
  let excluded = 0;
  for (const decision of input.decisions) {
    const mr = decision.mod.modrinth?.downloadUrl;
    // mediafilez.forgecdn.net answers with Access-Control-Allow-Origin: *, so the browser can fetch it.
    const cf = !mr && decision.mod.curseforge?.allowDistribution ? decision.mod.curseforge.downloads.find((u) => u.startsWith("https://mediafilez.forgecdn.net/")) : undefined;
    const url = mr?.startsWith("https://cdn.modrinth.com/") ? mr : cf;
    if (decision.action === "cdn" && url) {
      const name = safeName(decision.mod.fileName);
      if (!name.endsWith(".jar") || seen.has(name)) continue;
      seen.add(name);
      files.push({
        name,
        modName: decision.mod.name,
        ...(url === cf ? { source: "curseforge" as const } : {}),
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
    fromCurseForge: files.filter((file) => file.source === "curseforge").length,
    serverOnly,
    notOnModrinth,
    excluded,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    files,
  };
}
