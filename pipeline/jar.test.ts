import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makeJar, readJarMeta, readModsToml } from "./jar.ts";

describe("jar metadata", () => {
  it("reads fabric.mod.json", () => {
    const jar = makeJar({
      "fabric.mod.json": JSON.stringify({
        id: "example",
        name: "Example",
        version: "1.2.3",
        description: "Hello",
        authors: ["Ada"],
        license: "MIT",
        environment: "client",
        icon: "assets/example/icon.png",
      }),
    });
    const meta = readJarMeta(jar);
    assert.equal(meta?.modId, "example");
    assert.equal(meta?.license, "MIT");
    assert.equal(meta?.clientSide, "required");
    assert.equal(meta?.serverSide, "unsupported");
  });

  it("reads forge and neoforge toml", () => {
    const toml = `
license="MIT"
[[mods]]
modId="example"
version="9"
displayName="Example Mod"
description='''A forge mod.'''
logoFile="logo.png"
`;
    const parsed = readModsToml(toml);
    assert.equal(parsed.modId, "example");
    assert.equal(parsed.name, "Example Mod");
    assert.equal(parsed.license, "MIT");
    const jar = makeJar({ "META-INF/neoforge.mods.toml": toml });
    assert.equal(readJarMeta(jar)?.version, "9");
  });
});
