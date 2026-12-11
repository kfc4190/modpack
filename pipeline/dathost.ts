import type { ListedFile } from "./types.ts";

export type DatHostOptions = {
  email: string;
  password: string;
  serverId: string;
  /** Defaults to https://dathost.net/api/0.1 */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

/**
 * Read-only DatHost client.
 * List:  GET /game-servers/{id}/files?path=&max_depth=
 * Bytes: GET /game-servers/{id}/files/{path}
 * A directory path downloads a zip of that folder. This client never uploads,
 * deletes, moves, or changes a server.
 */
export class DatHostClient {
  private readonly base: string;
  private readonly auth: string;
  private readonly fetchImpl: typeof fetch;
  private readonly serverId: string;

  constructor(options: DatHostOptions) {
    this.serverId = options.serverId;
    this.base = (options.baseUrl ?? "https://dathost.net/api/0.1").replace(/\/$/, "");
    this.auth = `Basic ${Buffer.from(`${options.email}:${options.password}`).toString("base64")}`;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async list(path = "", maxDepth?: number): Promise<ListedFile[]> {
    const query = new URLSearchParams({ path, hide_default_files: "false", include_deleted_files: "false" });
    if (maxDepth) query.set("max_depth", String(maxDepth));
    const url = `${this.base}/game-servers/${encodeURIComponent(this.serverId)}/files?${query}`;
    const payload = await this.getJson(url);
    return normalizeListing(payload, path);
  }

  async download(path: string): Promise<Buffer> {
    const url = `${this.base}/game-servers/${encodeURIComponent(this.serverId)}/files/${encodeSegments(path)}`;
    const response = await this.fetchImpl(url, { method: "GET", headers: { authorization: this.auth, accept: "*/*" } });
    if (!response.ok) {
      throw new Error(`DatHost download failed (${response.status}) for ${path.split("/").pop()}`);
    }
    return Buffer.from(await response.arrayBuffer());
  }

  private async getJson(url: string): Promise<unknown> {
    const response = await this.fetchImpl(url, {
      method: "GET",
      headers: { authorization: this.auth, accept: "application/json" },
    });
    if (!response.ok) throw new Error(`DatHost list failed (${response.status})`);
    return response.json();
  }
}

export function encodeSegments(path: string): string {
  return path
    .split("/")
    .filter((part) => part.length > 0)
    .map((part) => encodeURIComponent(part))
    .join("/");
}

export function normalizeListing(payload: unknown, requestedPath: string): ListedFile[] {
  const rows = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { files?: unknown }).files)
      ? ((payload as { files: unknown[] }).files)
      : [];
  return rows.map((row) => {
    const record = row as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name : "";
    // DatHost answers with paths relative to the requested folder ("x.jar" for path=mods).
    const listed = typeof record.path === "string" && record.path.length > 0 ? record.path : name;
    const prefix = requestedPath.replace(/^\/+|\/+$/g, "");
    const rawPath = prefix && !listed.startsWith(`${prefix}/`) ? joinPath(prefix, listed) : listed;
    const size = numberField(record, ["size", "size_bytes", "file_size"]) ?? 0;
    const modifiedAt = timeField(record);
    const isDir = Boolean(record.is_dir ?? record.is_directory ?? record.directory ?? rawPath.endsWith("/"));
    return { path: rawPath.replace(/\/+$/, ""), size, modifiedAt, isDir };
  });
}

function joinPath(dir: string, name: string): string {
  if (!dir) return name;
  if (!name) return dir;
  return `${dir.replace(/\/+$/, "")}/${name}`;
}

function numberField(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

function timeField(record: Record<string, unknown>): number | null {
  const value = record.modified_at ?? record.mod_time ?? record.mtime ?? record.modified;
  if (typeof value === "number" && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
    const asNum = Number(value);
    if (Number.isFinite(asNum)) return asNum > 1e12 ? asNum : asNum * 1000;
  }
  return null;
}
