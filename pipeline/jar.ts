import { unzipSync, strFromU8, zipSync, strToU8 } from "fflate";
import type { Side } from "./types.ts";

export type JarMeta = {
  modId: string;
  name: string;
  version: string;
  description: string;
  authors: string[];
  license: string | null;
  icon: string | null;
  environment: string | null;
  clientSide: Side;
  serverSide: Side;
};

function sideFromEnvironment(environment: string | null): { clientSide: Side; serverSide: Side } {
  if (environment === "client") return { clientSide: "required", serverSide: "unsupported" };
  if (environment === "server") return { clientSide: "unsupported", serverSide: "required" };
  return { clientSide: "unknown", serverSide: "unknown" };
}

function authorsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object" && "name" in entry) return String((entry as { name: unknown }).name);
      return "";
    })
    .filter(Boolean);
}

/** Small TOML reader for the mods.toml fields we care about. */
export function readModsToml(text: string): Partial<JarMeta> {
  const mods = text.split(/\[\[mods\]\]/i).slice(1);
  const body = mods[0] ?? text;
  const grab = (key: string): string | null => {
    const quoted = body.match(new RegExp(`^\\s*${key}\\s*=\\s*"""([\\s\\S]*?)"""`, "m"));
    if (quoted?.[1]) return quoted[1].trim();
    const triple = body.match(new RegExp(`^\\s*${key}\\s*=\\s*'''([\\s\\S]*?)'''`, "m"));
    if (triple?.[1]) return triple[1].trim();
    const line = body.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m"));
    return line?.[1]?.trim() ?? null;
  };
  const license = text.match(/^\s*license\s*=\s*"([^"]*)"/m)?.[1] ?? null;
  return {
    modId: grab("modId") ?? "unknown",
    name: grab("displayName") ?? grab("modId") ?? "Unknown mod",
    version: grab("version") ?? "0.0.0",
    description: grab("description") ?? "",
    license,
    icon: grab("logoFile"),
    authors: [],
  };
}

export function readJarMeta(bytes: Uint8Array): JarMeta | null {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    return null;
  }
  const text = (path: string) => (files[path] ? strFromU8(files[path]) : null);
  const fabric = text("fabric.mod.json");
  if (fabric) {
    const json = JSON.parse(fabric) as {
      id?: string;
      name?: string;
      version?: string;
      description?: string;
      authors?: unknown;
      license?: string;
      icon?: string;
      environment?: string;
    };
    const environment = json.environment ?? null;
    return {
      modId: json.id ?? "unknown",
      name: json.name ?? json.id ?? "Unknown mod",
      version: json.version ?? "0.0.0",
      description: json.description ?? "",
      authors: authorsOf(json.authors),
      license: json.license ?? null,
      icon: json.icon ?? null,
      environment,
      ...sideFromEnvironment(environment),
    };
  }
  const quilt = text("quilt.mod.json");
  if (quilt) {
    const json = JSON.parse(quilt) as {
      quilt_loader?: {
        id?: string;
        version?: string;
        metadata?: { name?: string; description?: string; contributors?: Record<string, string>; icon?: string; license?: string };
      };
    };
    const loader = json.quilt_loader;
    return {
      modId: loader?.id ?? "unknown",
      name: loader?.metadata?.name ?? loader?.id ?? "Unknown mod",
      version: loader?.version ?? "0.0.0",
      description: loader?.metadata?.description ?? "",
      authors: Object.keys(loader?.metadata?.contributors ?? {}),
      license: loader?.metadata?.license ?? null,
      icon: loader?.metadata?.icon ?? null,
      environment: null,
      clientSide: "unknown",
      serverSide: "unknown",
    };
  }
  const toml = text("META-INF/neoforge.mods.toml") ?? text("META-INF/mods.toml");
  if (toml) {
    const parsed = readModsToml(toml);
    return {
      modId: parsed.modId ?? "unknown",
      name: parsed.name ?? "Unknown mod",
      version: parsed.version ?? "0.0.0",
      description: parsed.description ?? "",
      authors: [],
      license: parsed.license ?? null,
      icon: parsed.icon ?? null,
      environment: null,
      clientSide: "unknown",
      serverSide: "unknown",
    };
  }
  return null;
}

export function makeJar(files: Record<string, string | Uint8Array>): Buffer {
  const entries: Record<string, Uint8Array> = {};
  for (const [name, value] of Object.entries(files)) {
    entries[name] = typeof value === "string" ? strToU8(value) : value;
  }
  return Buffer.from(zipSync(entries));
}
