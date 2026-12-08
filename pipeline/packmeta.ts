import { strFromU8, unzipSync } from "fflate";

export type PackMeta = { name: string | null; summary: string | null; source: string | null };
type Reader = { list(path: string, depth?: number): Promise<Array<{ path: string; isDir: boolean; size: number }>>; download(path: string): Promise<Buffer> };

const DEFAULT_MOTD = /^(a minecraft server|minecraft server)?$/i;

/** Pack name and summary from files a server admin may have dropped on the server. Read-only. */
export async function readPackMeta(reader: Reader): Promise<PackMeta> {
  let root: Array<{ path: string; isDir: boolean; size: number }> = [];
  try {
    root = await reader.list("", 1);
  } catch {
    return { name: null, summary: null, source: null };
  }
  const has = (name: string) => root.find((file) => !file.isDir && file.path.replace(/^\/+/, "") === name);
  const text = async (name: string) => (await reader.download(name)).toString("utf8");
  try {
    if (has("modrinth.index.json")) {
      const json = JSON.parse(await text("modrinth.index.json")) as { name?: string; summary?: string };
      if (json.name) return { name: json.name, summary: json.summary ?? null, source: "modrinth.index.json" };
    }
    const mrpack = root.find((file) => !file.isDir && file.path.endsWith(".mrpack") && file.size < 50_000_000);
    if (mrpack) {
      const files = unzipSync(new Uint8Array(await reader.download(mrpack.path)));
      const index = files["modrinth.index.json"];
      if (index) {
        const json = JSON.parse(strFromU8(index)) as { name?: string; summary?: string };
        if (json.name) return { name: json.name, summary: json.summary ?? null, source: mrpack.path };
      }
    }
    if (has("pack.toml")) {
      const toml = await text("pack.toml");
      const name = toml.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
      const description = toml.match(/^description\s*=\s*"([^"]+)"/m)?.[1];
      if (name) return { name, summary: description ?? null, source: "pack.toml" };
    }
    if (has("server.properties")) {
      const motd = (await text("server.properties")).match(/^motd=(.*)$/m)?.[1]?.replace(/\\u00A7.|§./g, "").trim() ?? "";
      if (motd && !DEFAULT_MOTD.test(motd)) return { name: null, summary: motd, source: "server.properties motd" };
    }
  } catch {
    /* metadata is optional */
  }
  return { name: null, summary: null, source: null };
}
