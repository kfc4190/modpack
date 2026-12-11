import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makeJar } from "./jar.ts";
import { FixtureModrinth } from "./modrinth.ts";
import { isVanishedFile, scanRemote, type ReadOnlyFiles } from "./scan.ts";

const jar = (id: string) => makeJar({ "fabric.mod.json": JSON.stringify({ id, name: id, version: "1.0.0", license: "MIT" }) });

describe("remote scan while the server changes", () => {
  it("recognises a file that vanished", () => {
    assert.equal(isVanishedFile(new Error("DatHost download failed (404) for x.jar")), true);
    assert.equal(isVanishedFile(new Error("DatHost list failed (500)")), false);
  });

  it("lists again when a mod is removed mid-scan, and ends up matching the server", async () => {
    const a = jar("alpha");
    const b = jar("beta");
    let listings = 0;
    let failedOnce = false;
    const files: ReadOnlyFiles = {
      async list(path) {
        if (path === "mods") {
          listings++;
          const rows = [{ path: "mods/a.jar", size: a.length, modifiedAt: null, isDir: false }];
          // The first listing still contains b.jar, which the owner deletes before it is read.
          if (listings === 1) rows.push({ path: "mods/b.jar", size: b.length, modifiedAt: null, isDir: false });
          return rows;
        }
        if (path === "versions") {
          return [{ path: "versions/v/v.json", size: 10, modifiedAt: null, isDir: false }];
        }
        return [];
      },
      async download(path) {
        if (path === "mods/a.jar") return a;
        if (path === "mods/b.jar") {
          failedOnce = true;
          throw new Error("DatHost download failed (404) for b.jar");
        }
        if (path === "versions/v/v.json") return Buffer.from(JSON.stringify({ id: "fabric-loader-0.20.1-1.21.1", inheritsFrom: "1.21.1" }));
        throw new Error("unexpected " + path);
      },
    };
    const scan = await scanRemote(files, new FixtureModrinth(new Map()), { waitMs: 1 });
    assert.equal(failedOnce, true);
    assert.equal(listings, 2);
    assert.deepEqual(scan.mods.map((mod) => mod.modId), ["alpha"]);
  });

  it("does not hide other errors", async () => {
    const files: ReadOnlyFiles = {
      async list() { throw new Error("DatHost list failed (500)"); },
      async download() { return Buffer.alloc(0); },
    };
    await assert.rejects(scanRemote(files, new FixtureModrinth(new Map()), { waitMs: 1 }), /500/);
  });
});
