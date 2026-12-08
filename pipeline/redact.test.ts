import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { redact } from "./redact.ts";

describe("redact", () => {
  it("strips host, user, password, server id, and paths", () => {
    const text = redact(
      "login owner@example.com password=s3cret at /home/mc/server id 6a7e60328d5275b6d54022a4 host mc.example",
      {
        email: "owner@example.com",
        password: "s3cret",
        serverId: "6a7e60328d5275b6d54022a4",
        serverDir: "/home/mc/server",
        host: "mc.example",
      },
    );
    assert.equal(text.includes("owner@example.com"), false);
    assert.equal(text.includes("s3cret"), false);
    assert.equal(text.includes("6a7e60328d5275b6d54022a4"), false);
    assert.equal(text.includes("/home/mc/server"), false);
    assert.equal(text.includes("mc.example"), false);
    assert.match(text, /\[server\]/);
  });

  it("leaves the public join address alone", () => {
    const text = redact("join cosmos.dathost.net:17094", { host: "10.0.0.8" });
    assert.match(text, /cosmos\.dathost\.net:17094/);
  });

  it("does not wire a Discord webhook", () => {
    const source = readFileSync(new URL("./announce.ts", import.meta.url), "utf8");
    assert.equal(source.includes("discord.com/api/webhooks"), false);
    assert.match(source, /NO-OP HOOK/);
  });
});
