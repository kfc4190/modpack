import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readJarMeta } from "./jar.ts";
import type { ModrinthClient } from "./modrinth.ts";
import type { ModRecord, SiteConfig } from "./types.ts";
import { sha1, sha512 } from "./util.ts";

/** Extra client-only jars from site.config.json, skipped when that mod id is already on the server. */
export async function loadClientMods(
  config: SiteConfig,
  projectRoot: string,
  modrinth: ModrinthClient,
  already: Set<string>,
): Promise<ModRecord[]> {
  const records: ModRecord[] = [];
  for (const spec of config.clientMods) {
    if (!spec.path) {
      throw new Error(
        "clientMods entries need a local jar path. A Modrinth slug without a file is not fetched during an offline run.",
      );
    }
    const bytes = readFileSync(join(projectRoot, spec.path));
    const digest = sha1(bytes);
    const meta = readJarMeta(bytes);
    const found = await modrinth.byHashes([digest]);
    const hit = found.get(digest);
    const primary = hit?.version.files.find((file) => file.primary) ?? hit?.version.files[0];
    const modId = meta?.modId ?? hit?.project.slug ?? spec.path;
    if (already.has(modId)) continue;
    const environment = spec.env;
    records.push({
      fileName: spec.path.split("/").pop() ?? spec.path,
      modId,
      name: hit?.project.title ?? meta?.name ?? modId,
      version: meta?.version ?? hit?.version.version_number ?? "0.0.0",
      sha1: digest,
      sha512: sha512(bytes),
      size: bytes.length,
      description: hit?.project.description ?? meta?.description ?? "",
      authors: meta?.authors ?? [],
      license: meta?.license ?? null,
      categories: hit?.project.categories ?? [],
      clientSide: environment?.client ?? (hit ? (hit.project.client_side as ModRecord["clientSide"]) : meta?.clientSide ?? "required"),
      serverSide: environment?.server ?? (hit ? (hit.project.server_side as ModRecord["serverSide"]) : "unsupported"),
      jarEnvironment: meta?.environment ?? "client",
      modrinth:
        hit && primary
          ? { projectId: hit.project.id, slug: hit.project.slug, versionId: hit.version.id, downloadUrl: primary.url }
          : null,
      iconPath: null,
      source: hit ? "modrinth" : "jar",
      bytes,
    });
  }
  return records;
}
