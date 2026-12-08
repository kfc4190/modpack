import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectLoader, neoforgeMinecraftFallback } from "./loader.ts";

describe("loader detection", () => {
  it("reads a Fabric version json", () => {
    const hit = detectLoader([
      {
        path: "versions/fabric-loader-0.20.1-1.21.11/fabric-loader-0.20.1-1.21.11.json",
        text: JSON.stringify({ id: "fabric-loader-0.20.1-1.21.11", inheritsFrom: "1.21.11" }),
      },
    ]);
    assert.equal(hit.loader, "fabric");
    assert.equal(hit.loaderVersion, "0.20.1");
    assert.equal(hit.minecraft, "1.21.11");
  });

  it("reads a Quilt loader version that contains a dash", () => {
    const hit = detectLoader([
      { path: "versions/quilt.json", text: JSON.stringify({ id: "quilt-loader-0.27.1-beta.1-1.21.1" }) },
    ]);
    assert.equal(hit.loader, "quilt");
    assert.equal(hit.loaderVersion, "0.27.1-beta.1");
    assert.equal(hit.minecraft, "1.21.1");
  });

  it("reads Forge from the library path and unix args", () => {
    const hit = detectLoader([
      {
        path: "libraries/net/minecraftforge/forge/1.20.1-47.3.12/unix_args.txt",
        text: "--fml.mcVersion 1.20.1 --fml.forgeVersion 47.3.12\n",
      },
    ]);
    assert.equal(hit.loader, "forge");
    assert.equal(hit.loaderVersion, "47.3.12");
    assert.equal(hit.minecraft, "1.20.1");
  });

  it("reads NeoForge from inheritsFrom and falls back to its version scheme", () => {
    const hit = detectLoader([
      { path: "versions/neoforge-21.1.80/neoforge-21.1.80.json", text: JSON.stringify({ id: "neoforge-21.1.80", inheritsFrom: "1.21.1" }) },
    ]);
    assert.equal(hit.loader, "neoforge");
    assert.equal(hit.loaderVersion, "21.1.80");
    assert.equal(hit.minecraft, "1.21.1");
    assert.equal(neoforgeMinecraftFallback("21.1.80"), "1.21.1");
    assert.equal(neoforgeMinecraftFallback("21.0.17"), "1.21");
  });

  it("supplements the game version from a server jar version.json", () => {
    const hit = detectLoader([
      { path: "libraries/net/fabricmc/fabric-loader/0.20.1/fabric-loader-0.20.1.jar" },
      { path: "versions/1.21.11/server.jar", text: JSON.stringify({ id: "1.21.11", name: "1.21.11" }) },
    ]);
    assert.equal(hit.loader, "fabric");
    assert.equal(hit.loaderVersion, "0.20.1");
    assert.equal(hit.minecraft, "1.21.11");
  });
});
