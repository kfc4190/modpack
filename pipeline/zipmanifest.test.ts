import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Decision, ModRecord } from "./types.ts";
import { buildZipManifest, zipName } from "./zipmanifest.ts";

function mod(name: string, extra: Partial<ModRecord> = {}): ModRecord {
  return {
    fileName: `${name}.jar`,
    modId: name,
    name: name.toUpperCase(),
    version: "1.0.0",
    sha1: "a".repeat(40),
    sha512: "b".repeat(128),
    size: 100,
    description: "",
    authors: [],
    license: "MIT",
    categories: [],
    clientSide: "required",
    serverSide: "required",
    jarEnvironment: null,
    modrinth: { projectId: "p", slug: name, versionId: "v", downloadUrl: `https://cdn.modrinth.com/data/p/versions/v/${name}.jar` },
    iconPath: null,
    source: "modrinth",
    ...extra,
  };
}

const decision = (m: ModRecord, action: Decision["action"]): Decision => ({ mod: m, action, reason: "", manualLink: "" });

describe("zip manifest", () => {
  it("lists only CDN mods and counts the rest honestly", () => {
    const manifest = buildZipManifest({
      version: "2.3.4",
      minecraft: "1.20.1",
      loader: "forge",
      loaderVersion: "47.4.29",
      decisions: [
        decision(mod("zeta"), "cdn"),
        decision(mod("alpha"), "cdn"),
        decision(mod("server", { clientSide: "unsupported" }), "exclude-server"),
        decision(mod("closed", { modrinth: null, license: "All Rights Reserved" }), "manual"),
        decision(mod("bundled", { modrinth: null }), "override"),
        decision(mod("hidden"), "exclude-config"),
      ],
    });
    assert.equal(manifest.zipName, "Modpack-mods-2.3.4.zip");
    assert.equal(manifest.total, 6);
    assert.equal(manifest.included, 2);
    assert.equal(manifest.serverOnly, 1);
    assert.equal(manifest.notOnModrinth, 2);
    assert.equal(manifest.excluded, 1);
    assert.deepEqual(manifest.files.map((file) => file.name), ["alpha.jar", "zeta.jar"]);
    assert.equal(manifest.totalBytes, 200);
    assert.equal(manifest.included + manifest.serverOnly + manifest.notOnModrinth + manifest.excluded, manifest.total);
  });

  it("keeps flat file names and refuses non-Modrinth URLs", () => {
    const manifest = buildZipManifest({
      version: "1.0.0",
      minecraft: "1.20.1",
      loader: "forge",
      loaderVersion: "1",
      decisions: [
        decision(mod("x", { fileName: "../evil/x[FORGE].jar" }), "cdn"),
        decision(mod("y", { modrinth: { projectId: "p", slug: "y", versionId: "v", downloadUrl: "https://example.com/y.jar" } }), "cdn"),
      ],
    });
    assert.deepEqual(manifest.files.map((file) => file.name), ["x[FORGE].jar"]);
    assert.equal(manifest.notOnModrinth, 1);
  });

  it("names the zip after the pack version", () => {
    assert.equal(zipName("3.1.0"), "Modpack-mods-3.1.0.zip");
    assert.equal(zipName("3.4.55", "Custom Modpack"), "Custom-Modpack-mods-3.4.55.zip");
    assert.equal(zipName("1.0.0", "Mon pack / été"), "Mon-pack-ete-mods-1.0.0.zip");
  });
});
