import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decideMod, isAllRightsReserved } from "./license.ts";
import type { ModRecord, SiteConfig } from "./types.ts";

const config = {
  licenseAllowlist: [],
  excludeMods: [],
  manualModLinks: { beta: "" },
} as SiteConfig;

function mod(partial: Partial<ModRecord>): ModRecord {
  return {
    fileName: "mod.jar",
    modId: "mod",
    name: "Mod",
    version: "1.0.0",
    sha1: "a".repeat(40),
    sha512: "b".repeat(128),
    size: 10,
    description: "",
    authors: ["Author"],
    license: "MIT",
    categories: [],
    clientSide: "required",
    serverSide: "required",
    jarEnvironment: "*",
    modrinth: null,
    iconPath: null,
    source: "jar",
    ...partial,
  };
}

describe("license", () => {
  it("recognises both spellings of all rights reserved", () => {
    assert.equal(isAllRightsReserved("All-Rights-Reserved"), true);
    assert.equal(isAllRightsReserved("All Rights Reserved"), true);
    assert.equal(isAllRightsReserved("MIT"), false);
  });

  it("keeps Modrinth files even when the license is all rights reserved", () => {
    const decision = decideMod(
      mod({
        license: "All Rights Reserved",
        modrinth: { projectId: "p", slug: "voice", versionId: "v", downloadUrl: "https://cdn.modrinth.com/data/v.jar" },
        source: "modrinth",
      }),
      config,
    );
    assert.equal(decision.action, "cdn");
  });

  it("does not redistribute an all-rights-reserved jar that is not on Modrinth", () => {
    const decision = decideMod(mod({ modId: "beta", license: "All-Rights-Reserved", authors: ["rimuru.dev"] }), config);
    assert.equal(decision.action, "manual");
  });

  it("allowlists a jar the owner has permission to bundle", () => {
    const decision = decideMod(mod({ modId: "beta", license: "All-Rights-Reserved" }), {
      ...config,
      licenseAllowlist: ["beta"],
    });
    assert.equal(decision.action, "override");
  });

  it("drops server-only mods and config exclusions", () => {
    assert.equal(decideMod(mod({ clientSide: "unsupported", serverSide: "required" }), config).action, "exclude-server");
    assert.equal(decideMod(mod({ modId: "skip-me" }), { ...config, excludeMods: ["skip-me"] }).action, "exclude-config");
  });

  it("keeps client-only mods in the pack", () => {
    const decision = decideMod(
      mod({
        clientSide: "required",
        serverSide: "unsupported",
        modrinth: { projectId: "m", slug: "modmenu", versionId: "v", downloadUrl: "https://cdn.modrinth.com/data/m.jar" },
      }),
      config,
    );
    assert.equal(decision.action, "cdn");
  });
});
