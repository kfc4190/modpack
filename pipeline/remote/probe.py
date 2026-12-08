#!/usr/bin/env python3
"""Read-only probe for a Minecraft server directory. Prints JSON to stdout."""
import hashlib
import json
import os
import sys
import zipfile


def digest(path):
    h1 = hashlib.sha1()
    h5 = hashlib.sha512()
    size = 0
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            size += len(chunk)
            h1.update(chunk)
            h5.update(chunk)
    return size, h1.hexdigest(), h5.hexdigest()


def rel(root, path):
    return os.path.relpath(path, root).replace(os.sep, "/")


def main():
    root = os.path.abspath(sys.argv[1])
    mods = []
    configs = []
    mods_dir = os.path.join(root, "mods")
    if os.path.isdir(mods_dir):
        for dirpath, _, files in os.walk(mods_dir):
            for name in files:
                if not name.endswith(".jar") or name.endswith(".disabled"):
                    continue
                path = os.path.join(dirpath, name)
                size, sha1, sha512 = digest(path)
                mods.append({"path": rel(root, path), "size": size, "sha1": sha1, "sha512": sha512})
    config_dir = os.path.join(root, "config")
    if os.path.isdir(config_dir):
        for dirpath, _, files in os.walk(config_dir):
            for name in files:
                path = os.path.join(dirpath, name)
                size, sha1, sha512 = digest(path)
                configs.append({"path": rel(root, path), "size": size, "sha1": sha1, "sha512": sha512})
    evidence = []
    jar_versions = []
    candidates = []
    for folder, limit in (
        (os.path.join(root, "versions"), 4),
        (os.path.join(root, "libraries", "net", "fabricmc", "fabric-loader"), 8),
        (os.path.join(root, "libraries", "org", "quiltmc", "quilt-loader"), 8),
        (os.path.join(root, "libraries", "net", "minecraftforge", "forge"), 8),
        (os.path.join(root, "libraries", "net", "neoforged", "neoforge"), 8),
    ):
        if not os.path.isdir(folder):
            continue
        for dirpath, dirs, files in os.walk(folder):
            if rel(root, dirpath).count("/") > limit:
                dirs.clear()
                continue
            for name in files:
                if name.endswith((".json", ".txt", ".jar", ".properties")):
                    candidates.append(os.path.join(dirpath, name))
    for name in os.listdir(root):
        if name.endswith((".properties", ".txt", ".json")) or name in ("run.sh", "user_jvm_args.txt"):
            candidates.append(os.path.join(root, name))
    seen = set()
    for path in candidates:
        if not os.path.isfile(path):
            continue
        name = rel(root, path)
        if name in seen:
            continue
        seen.add(name)
        if path.endswith(".jar"):
            try:
                with zipfile.ZipFile(path) as archive:
                    if "version.json" in archive.namelist():
                        info = archive.getinfo("version.json")
                        if info.file_size < 100_000:
                            jar_versions.append(
                                {
                                    "path": name,
                                    "versionJson": archive.read("version.json").decode("utf-8", "replace"),
                                }
                            )
            except (OSError, zipfile.BadZipFile):
                pass
            continue
        if os.path.getsize(path) > 256_000:
            continue
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            evidence.append({"path": name, "text": handle.read()})
    json.dump(
        {"ok": True, "mods": mods, "configs": configs, "evidence": evidence, "jarVersions": jar_versions},
        sys.stdout,
    )


if __name__ == "__main__":
    main()
