import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it } from "node:test";
import { zipSync, strToU8 } from "fflate";
import { DatHostClient, normalizeListing } from "./dathost.ts";
import { readFileSync } from "node:fs";

describe("DatHost client", () => {
  it("normalises a file listing", () => {
    const files = normalizeListing(
      [
        { path: "config/example.jar", size: 12, modified_at: 1_700_000_000 },
        { name: "notes.txt", size_bytes: "4", is_dir: false },
      ],
      "config",
    );
    assert.equal(files[0]?.path, "config/example.jar");
    // The live API answers with paths relative to the requested folder.
    const live = normalizeListing([{ path: "cloth-config.jar", size: 1, deleted: false }], "mods");
    assert.equal(live[0]?.path, "mods/cloth-config.jar");
    assert.equal(files[0]?.modifiedAt, 1_700_000_000_000);
    assert.equal(files[1]?.path, "config/notes.txt");
    assert.equal(files[1]?.size, 4);
  });

  it("lists and downloads with basic auth and never writes", async () => {
    const zip = Buffer.from(zipSync({ "mods/example.jar": strToU8("jar") }));
    let seenAuth = "";
    let methods: string[] = [];
    const server: Server = createServer((req, res) => {
      methods.push(req.method ?? "");
      seenAuth = req.headers.authorization ?? "";
      if (req.method !== "GET") {
        res.writeHead(405);
        res.end("no");
        return;
      }
      if (req.url?.includes("/files?")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify([{ path: "mods/example.jar", size: 3, modified_at: "2026-12-08T10:00:00.000Z" }]));
        return;
      }
      res.writeHead(200, { "content-type": "application/zip" });
      res.end(zip);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const client = new DatHostClient({
      email: "owner@example.com",
      password: "secret-password",
      serverId: "server-id",
      baseUrl: `http://127.0.0.1:${address.port}/api/0.1`,
    });
    try {
      const listed = await client.list("mods", 1);
      assert.equal(listed[0]?.path, "mods/example.jar");
      const body = await client.download("mods");
      assert.equal(body.equals(zip), true);
      assert.equal(seenAuth, `Basic ${Buffer.from("owner@example.com:secret-password").toString("base64")}`);
      assert.deepEqual(methods, ["GET", "GET"]);
      assert.equal("upload" in client, false);
      const source = readFileSync(new URL("./dathost.ts", import.meta.url), "utf8");
      assert.equal(/method:\s*"POST"|method:\s*"PUT"|method:\s*"DELETE"/.test(source), false);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });
});
