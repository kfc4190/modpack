#!/usr/bin/env python3
"""Validate a .mrpack: index schema, hashes of every download (optional), override paths."""
import hashlib, json, sys, urllib.request, zipfile
p = sys.argv[1]; check_dl = "--download" in sys.argv
z = zipfile.ZipFile(p)
idx = json.loads(z.read("modrinth.index.json"))
assert idx["formatVersion"] == 1 and idx["game"] == "minecraft", "bad header"
assert "minecraft" in idx["dependencies"] and any(k in idx["dependencies"] for k in ("fabric-loader","forge","neoforge","quilt-loader")), "missing deps"
for f in idx["files"]:
    assert f["path"].startswith("mods/") and ".." not in f["path"], f["path"]
    assert set(f["hashes"]) >= {"sha1", "sha512"} and f["downloads"], f["path"]
    assert all(u.startswith("https://cdn.modrinth.com/") for u in f["downloads"]), f["path"]
    if check_dl:
        req = urllib.request.Request(f["downloads"][0], headers={"User-Agent": "kfc4190/modpack-validator"})
        b = urllib.request.urlopen(req, timeout=120).read()
        assert hashlib.sha1(b).hexdigest() == f["hashes"]["sha1"], "sha1 mismatch " + f["path"]
        assert hashlib.sha512(b).hexdigest() == f["hashes"]["sha512"], "sha512 mismatch " + f["path"]
        assert len(b) == f["fileSize"], "size mismatch " + f["path"]
for n in z.namelist():
    assert n == "modrinth.index.json" or n.startswith(("overrides/", "client-overrides/", "server-overrides/")), n
print(f"OK {p}: {len(idx['files'])} downloads, {len(z.namelist())-1} override files, deps {idx['dependencies']}, version {idx['versionId']}")
