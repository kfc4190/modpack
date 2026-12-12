import type { Decision, ModRecord, SiteConfig } from "./types.ts";

export function isAllRightsReserved(license: string | null | undefined): boolean {
  if (!license) return false;
  const n = license.toLowerCase().replace(/[^a-z]/g, "");
  // "All Right Reserved" (no s) is a common spelling in mod jars.
  return n === "allrightsreserved" || n === "allrightreserved" || n === "arr";
}

function listed(config: SiteConfig, mod: ModRecord, list: string[]): boolean {
  const keys = [mod.modId, mod.fileName, mod.name];
  return list.some((entry) => keys.includes(entry));
}

/**
 * Mods on Modrinth are referenced by CDN URL, whatever the license.
 * All-Rights-Reserved jars with no Modrinth file are not redistributed.
 * A missing license is treated the same way unless the mod id is allowlisted.
 * Server-only mods (client side unsupported) stay off the player pack.
 * A jar Modrinth does not know but CurseForge does follows the author's CurseForge distribution setting.
 */
export function decideMod(mod: ModRecord, config: SiteConfig): Decision {
  const manualLink = (config.manualModLinks[mod.modId] || "").trim();
  if (listed(config, mod, config.excludeMods)) {
    return { mod, action: "exclude-config", reason: "Listed in excludeMods.", manualLink };
  }
  if (mod.clientSide === "unsupported") {
    return {
      mod,
      action: "exclude-server",
      reason: "Server-only on Modrinth (client side unsupported).",
      manualLink,
    };
  }
  if (mod.modrinth?.downloadUrl) {
    return { mod, action: "cdn", reason: "Modrinth CDN file.", manualLink };
  }
  // CurseForge (only when Modrinth does not have the file): referenced by its official CDN URL
  // when the author allows third-party downloads, otherwise installed by hand from the CurseForge page.
  const cf = mod.curseforge;
  if (cf && cf.available && cf.allowDistribution && cf.downloads.length) {
    return { mod, action: "cdn", reason: "CurseForge CDN file (the author allows third-party downloads).", manualLink };
  }
  if (cf && !listed(config, mod, config.licenseAllowlist)) {
    return {
      mod,
      action: "manual",
      reason: cf.available
        ? "On CurseForge, but the author does not allow third-party downloads. Install it from the CurseForge page."
        : "On CurseForge, but the file is not available for download there.",
      manualLink: manualLink || cf.url,
    };
  }
  if (listed(config, mod, config.licenseAllowlist)) {
    return {
      mod,
      action: "override",
      reason: "Allowlisted for inclusion with explicit permission.",
      manualLink,
    };
  }
  if (isAllRightsReserved(mod.license)) {
    return {
      mod,
      action: "manual",
      reason: "All-Rights-Reserved and not on Modrinth. Not redistributed.",
      manualLink,
    };
  }
  if (!mod.license) {
    return {
      mod,
      action: "manual",
      reason: "No license in the jar and not on Modrinth. Not redistributed.",
      manualLink,
    };
  }
  return {
    mod,
    action: "override",
    reason: `License ${mod.license} allows bundling the jar in overrides.`,
    manualLink,
  };
}
