import type { LoaderName } from "./types.ts";

export type LoaderHit = {
  minecraft: string | null;
  loader: LoaderName | null;
  loaderVersion: string | null;
  evidence: string[];
};

const MC = String.raw`(\d+\.\d+(?:\.\d+)?)`;

function consider(
  best: LoaderHit,
  next: { minecraft?: string | null; loader?: LoaderName | null; loaderVersion?: string | null },
  why: string,
): void {
  if (next.minecraft && !best.minecraft) best.minecraft = next.minecraft;
  if (next.loader && !best.loader) best.loader = next.loader;
  if (next.loaderVersion && !best.loaderVersion) best.loaderVersion = next.loaderVersion;
  if (next.minecraft || next.loader || next.loaderVersion) best.evidence.push(why);
}

function neoforgeMinecraft(version: string): string | null {
  const match = version.match(/^(\d+)\.(\d+)\./);
  if (!match) return null;
  const major = match[1];
  const minor = Number(match[2]);
  if (minor === 0) return `1.${major}`;
  return `1.${major}.${minor}`;
}

export function detectLoader(files: Array<{ path: string; text?: string }>): LoaderHit {
  const best: LoaderHit = { minecraft: null, loader: null, loaderVersion: null, evidence: [] };
  for (const file of files) {
    const path = file.path.replaceAll("\\", "/");
    const text = file.text ?? "";
    let parsed: { id?: string; inheritsFrom?: string } | null = null;
    if (text.trim().startsWith("{")) {
      try {
        parsed = JSON.parse(text) as { id?: string; inheritsFrom?: string };
      } catch {
        parsed = null;
      }
    }
    const id = parsed?.id ?? "";
    const fabric = id.match(new RegExp(`^fabric-loader-(.+)-${MC}$`));
    if (fabric?.[1] && fabric[2]) {
      consider(best, { loader: "fabric", loaderVersion: fabric[1], minecraft: fabric[2] }, path);
    }
    const quilt = id.match(new RegExp(`^quilt-loader-(.+)-${MC}$`));
    if (quilt?.[1] && quilt[2]) {
      consider(best, { loader: "quilt", loaderVersion: quilt[1], minecraft: quilt[2] }, path);
    }
    const forgeId = id.match(new RegExp(`^${MC}-forge-(.+)$`));
    if (forgeId?.[1] && forgeId[2]) {
      consider(best, { loader: "forge", minecraft: forgeId[1], loaderVersion: forgeId[2] }, path);
    }
    const neoId = id.match(/^neoforge-(.+)$/);
    if (neoId?.[1]) {
      consider(
        best,
        {
          loader: "neoforge",
          loaderVersion: neoId[1],
          minecraft: parsed?.inheritsFrom ?? neoforgeMinecraft(neoId[1]),
        },
        path,
      );
    }
    if (parsed?.id && /^1\.\d+(?:\.\d+)?$/.test(parsed.id)) {
      consider(best, { minecraft: parsed.id }, `${path} version.json`);
    }
    if (parsed?.inheritsFrom && /^1\.\d+/.test(parsed.inheritsFrom)) {
      consider(best, { minecraft: parsed.inheritsFrom }, `${path} inheritsFrom`);
    }

    const fabricLauncher = path.match(/fabric-server-mc\.([0-9][^-/]*)-loader\.([0-9][^-/]*)-launcher/);
    if (fabricLauncher?.[1] && fabricLauncher[2]) {
      consider(best, { loader: "fabric", minecraft: fabricLauncher[1], loaderVersion: fabricLauncher[2] }, path);
    }
    const vanillaServer = path.match(/(?:^|\/)versions\/([0-9][^/]*)\/server-\1\.jar$/);
    if (vanillaServer?.[1]) consider(best, { minecraft: vanillaServer[1] }, path);
    const fabricLib = path.match(/fabric-loader\/([^/]+)\//);
    if (fabricLib?.[1]) consider(best, { loader: "fabric", loaderVersion: fabricLib[1] }, path);
    const quiltLib = path.match(/quilt-loader\/([^/]+)\//);
    if (quiltLib?.[1]) consider(best, { loader: "quilt", loaderVersion: quiltLib[1] }, path);
    const forgeLib = path.match(new RegExp(`forge/${MC}-([^/]+)/`));
    if (forgeLib?.[1] && forgeLib[2]) {
      consider(best, { loader: "forge", minecraft: forgeLib[1], loaderVersion: forgeLib[2] }, path);
    }
    const neoLib = path.match(/neoforge\/([^/]+)\//);
    if (neoLib?.[1]) {
      consider(
        best,
        { loader: "neoforge", loaderVersion: neoLib[1], minecraft: neoforgeMinecraft(neoLib[1]) },
        path,
      );
    }

    const forgeArgs = text.match(/--fml\.forgeVersion\s+(\S+)[\s\S]*?--fml\.mcVersion\s+(\S+)/);
    if (forgeArgs?.[1] && forgeArgs[2]) {
      consider(best, { loader: "forge", loaderVersion: forgeArgs[1], minecraft: forgeArgs[2] }, path);
    }
    const mcFirst = text.match(/--fml\.mcVersion\s+(\S+)[\s\S]*?--fml\.forgeVersion\s+(\S+)/);
    if (mcFirst?.[1] && mcFirst[2]) {
      consider(best, { loader: "forge", minecraft: mcFirst[1], loaderVersion: mcFirst[2] }, path);
    }
    const neoArgs = text.match(/--fml\.neoForgeVersion\s+(\S+)/i);
    const neoMc = text.match(/--fml\.mcVersion\s+(\S+)/);
    if (neoArgs?.[1] && /neoforge/i.test(path + text)) {
      consider(
        best,
        {
          loader: "neoforge",
          loaderVersion: neoArgs[1],
          minecraft: neoMc?.[1] ?? neoforgeMinecraft(neoArgs[1]),
        },
        path,
      );
    }
  }
  return best;
}

export function neoforgeMinecraftFallback(version: string): string | null {
  return neoforgeMinecraft(version);
}
