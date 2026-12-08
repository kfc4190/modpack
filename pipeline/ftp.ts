import { Client } from "basic-ftp";
import { Writable } from "node:stream";
import type { ListedFile } from "./types.ts";

export type FtpLike = {
  list(path: string): Promise<Array<{ name: string; size: number; modifiedAt?: Date; isDirectory: boolean }>>;
  downloadTo(dest: Writable | string, remote: string): Promise<void>;
  close(): void;
};

/**
 * FTP cannot hash on the server. List first, then download only files whose
 * size and modified time are not already in the local cache. Read-only:
 * this module never uploads or deletes.
 */
export function needsDownload(
  file: { path: string; size: number; modifiedAt: number | null },
  cache: Map<string, { size: number; modifiedAt: number | null }>,
): boolean {
  const hit = cache.get(file.path);
  if (!hit) return true;
  return hit.size !== file.size || hit.modifiedAt !== file.modifiedAt;
}

export async function connectFtp(options: {
  host: string;
  port: number;
  user: string;
  password: string;
  secure?: boolean;
}): Promise<FtpLike> {
  const client = new Client();
  await client.access({
    host: options.host,
    port: options.port,
    user: options.user,
    password: options.password,
    secure: options.secure ?? false,
  });
  return {
    list: async (path) => {
      const rows = await client.list(path);
      return rows.map((row) => ({
        name: row.name,
        size: row.size,
        modifiedAt: row.modifiedAt,
        isDirectory: row.isDirectory,
      }));
    },
    downloadTo: (dest, remote) => client.downloadTo(dest, remote),
    close: () => client.close(),
  };
}

export async function downloadToBuffer(ftp: FtpLike, remote: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const sink = new Writable({
    write(chunk, _enc, callback) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });
  await ftp.downloadTo(sink, remote);
  return Buffer.concat(chunks);
}

export async function listTree(ftp: FtpLike, dir: string, depth: number): Promise<ListedFile[]> {
  const rows = await ftp.list(dir);
  const out: ListedFile[] = [];
  for (const row of rows) {
    if (row.name === "." || row.name === "..") continue;
    const path = `${dir.replace(/\/+$/, "")}/${row.name}`;
    const modifiedAt = row.modifiedAt ? row.modifiedAt.getTime() : null;
    out.push({ path, size: row.size, modifiedAt, isDir: row.isDirectory });
    if (row.isDirectory && depth > 0) {
      out.push(...(await listTree(ftp, path, depth - 1)));
    }
  }
  return out;
}
