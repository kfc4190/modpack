import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { ConfigFile, ListedFile, LoaderName, ModRecord, ScanResult, Side } from "./types.ts";
import { sha1, sha512 } from "./util.ts";
import { detectLoader } from "./loader.ts";
import { readJarMeta } from "./jar.ts";
import type { ModrinthClient } from "./modrinth.ts";
import { detectionFromExport } from "./theme.ts";

function mapSide(value: string | null | undefined): Side {
  if (value === "required" || value === "optional" || value === "unsupported") return value;
  return "unknown";
}

function walk(dir: string, root: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) walk(path, root, out);
    else out.push(relative(root, path).replaceAll("\\", "/"));
  }
}

export function loadExport(dir: string): ScanResult {
  const raw = JSON.parse(readFileSync(join(dir, "mods.json"), "utf8")) as {
    minecraft_version: string;
    loader: LoaderName;
    loader_version: string;
    mods: Array<Record<string, unknown>>;
  };
  const mods: ModRecord[] = raw.mods.map((mod) => {
    const slug = typeof mod.modrinth_slug === "string" ? mod.modrinth_slug : null;
    const download = typeof mod.modrinth_download_url === "string" ? mod.modrinth_download_url : null;
    const icon = typeof mod.icon_url === "string" ? mod.icon_url : null;
    return {
      fileName: String(mod.file_name),
      modId: String(mod.mod_id),
      name: String(mod.name),
      version: String(mod.version),
      sha1: String(mod.sha1),
      sha512: String(mod.sha512),
      size: Number(mod.size_bytes),
      description: String(mod.description ?? ""),
      authors: Array.isArray(mod.authors) ? mod.authors.map(String) : [],
      license: typeof mod.license === "string" ? mod.license : null,
      categories: [
        ...(Array.isArray(mod.categories) ? mod.categories.map(String) : []),
        ...(Array.isArray(mod.additional_categories) ? mod.additional_categories.map(String) : []),
      ],
      clientSide: mapSide(mod.client_side as string | null),
      serverSide: mapSide(mod.server_side as string | null),
      jarEnvironment: typeof mod.jar_environment === "string" ? mod.jar_environment : null,
      modrinth:
        slug && download
          ? {
              projectId: String(mod.modrinth_project_id),
              slug,
              versionId: String(mod.modrinth_version_id),
              downloadUrl: download,
            }
          : null,
      iconPath: icon && !icon.startsWith("http") ? icon : iconFileFor(String(mod.mod_id)),
      source: download ? "modrinth" : "jar",
    };
  });
  let detection = null;
  try {
    detection = detectionFromExport(JSON.parse(readFileSync(join(dir, "theme.json"), "utf8")));
  } catch {
    detection = null;
  }
  return {
    minecraft: raw.minecraft_version,
    loader: raw.loader,
    loaderVersion: raw.loader_version,
    java: null,
    mods,
    configs: [],
    detection,
  };
}

function iconFileFor(modId: string): string | null {
  const known: Record<string, string> = {
    "cloth-config": "icons/cloth-config.webp",
    dnstnotb: "icons/dnstnotb.webp",
    "fabric-api": "icons/fabric-api.png",
    modmenu: "icons/modmenu.png",
    "placeholder-api": "icons/placeholder-api.png",
    voicechat: "icons/voicechat.png",
    rimulib_multi: "icons/rimulib-1.3.1-fabric.png",
    shooting_star_demo_multi: "icons/the-shooting-star-demo-1.6.1-fabric.png",
  };
  return known[modId] ?? null;
}

export async function scanLocal(root: string, modrinth: ModrinthClient): Promise<ScanResult> {
  const jarPaths: string[] = [];
  const modsDir = join(root, "mods");
  try {
    walk(modsDir, root, jarPaths);
  } catch {
    /* empty server */
  }
  const jars = jarPaths.filter((path) => path.endsWith(".jar") && !path.endsWith(".disabled"));
  const hashed = jars.map((path) => {
    const bytes = readFileSync(join(root, path));
    return { path, bytes, sha1: sha1(bytes), sha512: sha512(bytes), size: bytes.length, fileName: path.split("/").pop() ?? path };
  });
  const resolved = await modrinth.byHashes(hashed.map((jar) => jar.sha1));
  const mods: ModRecord[] = hashed.map((jar) => {
    const meta = readJarMeta(jar.bytes);
    const hit = resolved.get(jar.sha1);
    const primary = hit?.version.files.find((file) => file.primary) ?? hit?.version.files[0];
    return {
      fileName: jar.fileName,
      modId: meta?.modId ?? hit?.project.slug ?? jar.fileName,
      name: hit?.project.title ?? meta?.name ?? jar.fileName,
      version: meta?.version && !meta.version.includes("${") ? meta.version : hit?.version.version_number ?? meta?.version ?? "0.0.0",
      sha1: jar.sha1,
      sha512: jar.sha512,
      size: jar.size,
      description: hit?.project.description ?? meta?.description ?? "",
      authors: meta?.authors ?? [],
      license: meta?.license ?? null,
      categories: hit?.project.categories ?? [],
      clientSide: hit ? mapSide(hit.project.client_side) : meta?.clientSide ?? "unknown",
      serverSide: hit ? mapSide(hit.project.server_side) : meta?.serverSide ?? "unknown",
      jarEnvironment: meta?.environment ?? null,
      modrinth:
        hit && primary
          ? {
              projectId: hit.project.id,
              slug: hit.project.slug,
              versionId: hit.version.id,
              downloadUrl: primary.url,
            }
          : null,
      iconPath: null,
      source: hit ? "modrinth" : "jar",
      bytes: jar.bytes,
    };
  });

  const configPaths: string[] = [];
  try {
    walk(join(root, "config"), root, configPaths);
  } catch {
    /* no config directory */
  }
  const configs: ConfigFile[] = configPaths.map((path) => {
    const bytes = readFileSync(join(root, path));
    return { path, bytes, size: bytes.length, sha1: sha1(bytes), sha512: sha512(bytes) };
  });

  const evidence = collectEvidence(root);
  const detected = detectLoader(evidence);
  if (!detected.minecraft || !detected.loader || !detected.loaderVersion) {
    throw new Error(
      `Could not detect Minecraft and the loader under the server folder. Found minecraft=${detected.minecraft ?? "?"} loader=${detected.loader ?? "?"} version=${detected.loaderVersion ?? "?"}.`,
    );
  }
  return {
    minecraft: detected.minecraft,
    loader: detected.loader,
    loaderVersion: detected.loaderVersion,
    java: null,
    mods,
    configs,
    detection: null,
  };
}

function collectEvidence(root: string): Array<{ path: string; text?: string }> {
  const files: Array<{ path: string; text?: string }> = [];
  const addTree = (rel: string, depth: number) => {
    const dir = join(root, rel);
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      const path = join(dir, name);
      const stat = statSync(path);
      const child = `${rel}/${name}`.replace(/^\//, "");
      if (stat.isDirectory()) {
        if (depth > 0) addTree(child, depth - 1);
        continue;
      }
      if (name.endsWith(".json") || name.endsWith(".txt") || name.endsWith(".properties")) {
        if (stat.size < 256_000) files.push({ path: child, text: readFileSync(path, "utf8") });
      } else {
        files.push({ path: child });
      }
    }
  };
  addTree("versions", 2);
  addTree("libraries/net/fabricmc/fabric-loader", 2);
  addTree("libraries/org/quiltmc/quilt-loader", 2);
  addTree("libraries/net/minecraftforge/forge", 2);
  addTree("libraries/net/neoforged/neoforge", 2);
  for (const name of readdirSync(root)) {
    if (name.endsWith(".properties") || name === "unix_args.txt" || name === "win_args.txt") {
      files.push({ path: name, text: readFileSync(join(root, name), "utf8") });
    }
  }
  return files;
}

export type ReadOnlyFiles = {
  list(path: string, maxDepth?: number): Promise<ListedFile[]>;
  download(path: string): Promise<Buffer>;
};

/** A file listed a moment ago was removed or renamed before it could be read (the owner is editing mods/). */
export function isVanishedFile(error: unknown): boolean {
  return error instanceof Error && /\((404|410)\)|ENOENT|No such file|not found/i.test(error.message);
}

/**
 * Scans the server read-only. When a mod disappears between the listing and its download (a 404),
 * the whole scan starts again from a fresh listing instead of failing the run; the new listing no
 * longer contains the removed file, so the pack always matches what is on the server now.
 */
export async function scanRemote(
  files: ReadOnlyFiles,
  modrinth: ModrinthClient,
  options: { includeEvidence?: boolean; attempts?: number; waitMs?: number } = {},
): Promise<ScanResult> {
  const attempts = options.attempts ?? 4;
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await scanRemoteOnce(files, modrinth, options);
    } catch (error) {
      last = error;
      if (!isVanishedFile(error) || attempt === attempts) throw error;
      console.warn(`A file changed on the server during the scan (attempt ${attempt}/${attempts}); listing again.`);
      await new Promise((resolve) => setTimeout(resolve, options.waitMs ?? 6000 * attempt));
    }
  }
  throw last;
}

async function scanRemoteOnce(
  files: ReadOnlyFiles,
  modrinth: ModrinthClient,
  options: { includeEvidence?: boolean } = {},
): Promise<ScanResult> {
  const listed = await files.list("mods", 3);
  const jars = listed.filter((file) => !file.isDir && file.path.endsWith(".jar"));
  const downloaded = [];
  for (const jar of jars) {
    const bytes = await files.download(jar.path);
    downloaded.push({
      fileName: jar.path.split("/").pop() ?? jar.path,
      bytes,
      sha1: sha1(bytes),
      sha512: sha512(bytes),
      size: bytes.length,
    });
  }
  const resolved = await modrinth.byHashes(downloaded.map((jar) => jar.sha1));
  const mods: ModRecord[] = downloaded.map((jar) => {
    const meta = readJarMeta(jar.bytes);
    const hit = resolved.get(jar.sha1);
    const primary = hit?.version.files.find((file) => file.primary) ?? hit?.version.files[0];
    return {
      fileName: jar.fileName,
      modId: meta?.modId ?? hit?.project.slug ?? jar.fileName,
      name: hit?.project.title ?? meta?.name ?? jar.fileName,
      version: meta?.version && !meta.version.includes("${") ? meta.version : hit?.version.version_number ?? meta?.version ?? "0.0.0",
      sha1: jar.sha1,
      sha512: jar.sha512,
      size: jar.size,
      description: hit?.project.description ?? meta?.description ?? "",
      authors: meta?.authors ?? [],
      license: meta?.license ?? null,
      categories: hit?.project.categories ?? [],
      clientSide: hit ? mapSide(hit.project.client_side) : meta?.clientSide ?? "unknown",
      serverSide: hit ? mapSide(hit.project.server_side) : meta?.serverSide ?? "unknown",
      jarEnvironment: meta?.environment ?? null,
      modrinth:
        hit && primary
          ? { projectId: hit.project.id, slug: hit.project.slug, versionId: hit.version.id, downloadUrl: primary.url }
          : null,
      iconPath: null,
      source: hit ? "modrinth" : "jar",
      bytes: jar.bytes,
    };
  });
  const configs: ConfigFile[] = [];
  let configList: ListedFile[] = [];
  try {
    configList = await files.list("config", 6);
  } catch {
    configList = []; // no readable config folder
  }
  for (const file of configList) {
    if (file.isDir) continue;
    let bytes: Buffer;
    try {
      bytes = await files.download(file.path);
    } catch (error) {
      // The running server creates and deletes temp files under config/ (spark profiles, logs).
      // One vanished file must not drop every config; any other failure fails the scan loudly.
      if (isVanishedFile(error)) continue;
      throw error;
    }
    configs.push({ path: file.path, bytes, size: bytes.length, sha1: sha1(bytes), sha512: sha512(bytes) });
  }
  const evidence: Array<{ path: string; text?: string }> = [];
  if (options.includeEvidence !== false) {
    for (const folder of ["versions", "libraries/net/fabricmc/fabric-loader", "libraries/net/neoforged/neoforge", "libraries/net/minecraftforge/forge", "libraries/org/quiltmc/quilt-loader"]) {
      try {
        const rows = await files.list(folder, 3);
        for (const file of rows) {
          if (file.isDir) continue;
          if (file.size > 256_000 || (!file.path.endsWith(".json") && !file.path.endsWith(".txt") && !file.path.endsWith(".properties"))) {
            evidence.push({ path: file.path });
            continue;
          }
          const bytes = await files.download(file.path);
          evidence.push({ path: file.path, text: bytes.toString("utf8") });
        }
      } catch {
        /* optional folder */
      }
    }
  }
  const detected = detectLoader(evidence);
  if (!detected.minecraft || !detected.loader || !detected.loaderVersion) {
    throw new Error("Could not detect the Minecraft version and loader from the remote files.");
  }
  return {
    minecraft: detected.minecraft,
    loader: detected.loader,
    loaderVersion: detected.loaderVersion,
    java: null,
    mods,
    configs,
    detection: null,
  };
}
