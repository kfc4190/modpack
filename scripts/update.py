#!/usr/bin/env python3
"""Modpack updater: reads the mods on the DatHost server (read-only), rebuilds the
.mrpack when they change, and regenerates the site data in docs/data/.

Sources, tried in order: FTP (MC_FTP_*), then DatHost HTTP API (DATHOST_EMAIL/PASSWORD).
Never writes anything to the server.
"""
import argparse, datetime as dt, ftplib, hashlib, io, json, os, re, socket, sys, time, zipfile
import urllib.request, urllib.parse, base64

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = json.load(open(os.path.join(ROOT, "config/pack.json")))
NOTES = json.load(open(os.path.join(ROOT, "config/mod-notes.json")))
DATA = os.path.join(ROOT, "docs/data")
UA = "kfc4190/modpack-updater (https://github.com/kfc4190/modpack)"
TZ = dt.timezone(dt.timedelta(hours=1))  # display hint only; timestamps stored in UTC ISO


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def log(*a):
    print("[update]", *a, flush=True)


def jload(name, default):
    p = os.path.join(DATA, name)
    if os.path.exists(p):
        with open(p) as f:
            return json.load(f)
    return default


def jsave(name, obj):
    p = os.path.join(DATA, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False)
        f.write("\n")


# ---------------------------------------------------------------- sources
class FTPSource:
    name = "ftp"

    def __init__(self):
        self.host = os.environ["MC_FTP_HOST"]
        self.port = int(os.environ.get("MC_FTP_PORT") or 21)
        self.user = os.environ["MC_FTP_USER"]
        self.pw = os.environ["MC_FTP_PASSWORD"]

    def _conn(self):
        f = ftplib.FTP()
        f.connect(self.host, self.port, timeout=30)
        f.login(self.user, self.pw)
        f.set_pasv(True)
        # Some servers advertise an internal IP in PASV; always reuse the control host.
        f.trust_server_pasv_ipv4_address = False
        return f

    def _list(self, path):
        f = self._conn()
        try:
            out = []
            try:
                for name, facts in f.mlsd(path, facts=["type", "size"]):
                    if facts.get("type") == "file":
                        out.append({"path": name, "size": int(facts.get("size", 0))})
                return out
            except ftplib.error_perm:
                lines = []
                f.retrlines("LIST " + path, lines.append)
                for ln in lines:
                    parts = ln.split(None, 8)
                    if len(parts) == 9 and not ln.startswith("d"):
                        out.append({"path": parts[8], "size": int(parts[4])})
                return out
        finally:
            try: f.quit()
            except Exception: pass

    def list_mods(self):
        return [m for m in self._list("/mods") if m["path"].endswith(".jar")]

    def list_root(self):
        return self._list("/")

    def download(self, path):
        f = self._conn()
        buf = io.BytesIO()
        try:
            f.retrbinary("RETR /" + path.lstrip("/"), buf.write, blocksize=1 << 16)
        finally:
            try: f.quit()
            except Exception: pass
        return buf.getvalue()


class APISource:
    name = "dathost-api"
    BASE = "https://dathost.net/api/0.1/game-servers/"

    def __init__(self):
        self.sid = os.environ["DATHOST_SERVER_ID"]
        tok = base64.b64encode(f"{os.environ['DATHOST_EMAIL']}:{os.environ['DATHOST_PASSWORD']}".encode()).decode()
        self.hdr = {"Authorization": "Basic " + tok, "User-Agent": UA}

    def _get(self, url, timeout=120):
        req = urllib.request.Request(url, headers=self.hdr)  # GET only: read-only access
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()

    def list_mods(self):
        d = json.loads(self._get(self.BASE + self.sid + "/files?" + urllib.parse.urlencode({"path": "mods/", "with_filesizes": "true"})))
        return [{"path": x["path"], "size": x.get("size", 0)} for x in d if x["path"].endswith(".jar") and not x.get("deleted")]

    def list_root(self):
        d = json.loads(self._get(self.BASE + self.sid + "/files?" + urllib.parse.urlencode({"path": "", "with_filesizes": "true"})))
        return [{"path": x["path"], "size": x.get("size", 0)} for x in d if "/" not in x["path"].rstrip("/")]

    def server_info(self):
        return json.loads(self._get(self.BASE + self.sid))

    def download(self, path):
        return self._get(self.BASE + self.sid + "/files/" + urllib.parse.quote(path), timeout=600)


def pick_sources():
    srcs = []
    if os.environ.get("MC_FTP_HOST") and os.environ.get("MC_FTP_PASSWORD") and os.environ.get("MODPACK_SOURCE", "auto") in ("auto", "ftp"):
        srcs.append(FTPSource())
    if os.environ.get("DATHOST_EMAIL") and os.environ.get("DATHOST_PASSWORD") and os.environ.get("MODPACK_SOURCE", "auto") in ("auto", "api"):
        srcs.append(APISource())
    if not srcs:
        sys.exit("No server source configured (MC_FTP_* or DATHOST_* env).")
    return srcs


def with_fallback(srcs, op, *args):
    errs = []
    for s in srcs:
        try:
            return s, getattr(s, op)(*args)
        except Exception as e:  # noqa
            errs.append(f"{s.name}: {type(e).__name__}: {e}")
            log(f"{op} via {s.name} failed: {type(e).__name__}: {e}")
    raise RuntimeError(f"{op} failed on every source: " + " | ".join(errs))


# ---------------------------------------------------------------- jar inspection
def read_fmj(z):
    try:
        return json.loads(z.read("fabric.mod.json").decode("utf-8", "replace"), strict=False)
    except Exception:
        return {}


def lic_str(l):
    if isinstance(l, list):
        return ", ".join(map(str, l))
    return str(l or "")


def is_redistributable(license_text):
    t = (license_text or "").lower()
    if not t or "all rights" in t or "arr" == t or "proprietary" in t:
        return False
    return any(k.lower() in t for k in CFG["redistributable_licenses"])


def jar_assets(blob, mc):
    """Return (lang dict, {texture_id: png bytes}, icon bytes) from a jar and its nested jars."""
    lang, tex = {}, {}

    def scan(zb, depth=0):
        z = zipfile.ZipFile(io.BytesIO(zb))
        names = z.namelist()
        for n in names:
            m = re.match(r"assets/([^/]+)/lang/en_us\.json$", n)
            if m:
                try:
                    lang.update(json.loads(z.read(n).decode("utf-8", "replace"), strict=False))
                except Exception:
                    pass
            m = re.match(r"assets/([^/]+)/textures/(item|block|entity)/([^/]+)\.png$", n)
            if m and (m.group(1), m.group(3)) not in tex:
                tex[(m.group(1), m.group(3))] = z.read(n)
        if depth == 0:
            nested = [n for n in names if n.startswith("META-INF/jars/") and n.endswith(".jar")]
            # multi-version bundles: prefer the nested jar built for our MC version
            pref = [n for n in nested if mc in n] or nested
            for n in pref:
                try:
                    scan(z.read(n), 1)
                except Exception:
                    pass

    scan(blob)
    return lang, tex


def wiki_entries(mod_key, lang, tex):
    entries = []
    for k, v in lang.items():
        m = re.match(r"^(item|block|entity)\.([a-z0-9_-]+)\.([a-z0-9_/]+)$", k)
        if not m or m.group(2) in ("minecraft",):
            continue
        kind, ns, ident = m.groups()
        lore = [lang[x] for x in sorted(lang) if x.startswith(k + ".") and re.search(r"\.(lore\d*|desc\w*|tooltip\w*)$", x)]
        hint = lang.get(k + ".hint")
        t = tex.get((ns, ident)) or tex.get((ns, ident + "_0"))
        entries.append({
            "id": f"{ns}:{ident}", "kind": {"item": "item", "block": "bloc", "entity": "mob"}[kind],
            "name": v, "lore": lore, "hint": hint, "mod": mod_key, "_tex": t,
        })
    return entries


# ---------------------------------------------------------------- modrinth
def http_json(url, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def modrinth_lookup(sha1s):
    if not sha1s:
        return {}, {}
    vers = http_json("https://api.modrinth.com/v2/version_files", {"hashes": sha1s, "algorithm": "sha1"})
    pids = sorted({v["project_id"] for v in vers.values()})
    projs = {}
    if pids:
        for p in http_json("https://api.modrinth.com/v2/projects?ids=" + urllib.parse.quote(json.dumps(pids))):
            projs[p["id"]] = p
    return vers, projs


# ---------------------------------------------------------------- main
def bump(ver, kind):
    a, b, c = (list(map(int, ver.split("."))) + [0, 0, 0])[:3]
    if kind == "minor":
        return f"{a}.{b+1}.0"
    return f"{a}.{b}.{c+1}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "dist"))
    ap.add_argument("--force", action="store_true", help="rebuild even if nothing changed")
    ap.add_argument("--status-only", action="store_true", help="only detect changes and write status.json")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    gh_out = os.environ.get("GITHUB_OUTPUT")

    def output(k, v):
        log(f"output {k}={v}")
        if gh_out:
            with open(gh_out, "a") as f:
                f.write(f"{k}={v}\n")

    srcs = pick_sources()
    state = jload("state.json", {"files": {}})
    pack = jload("pack.json", {})
    speed = jload("speed.json", {"samples": []})
    runlog = jload("update-log.json", {"entries": []})

    src, listing = with_fallback(srcs, "list_mods")
    log(f"listing via {src.name}: {len(listing)} jars")
    output("source", src.name)
    cur = {m["path"]: m["size"] for m in listing}
    prev = {k: v["size"] for k, v in state["files"].items()}
    changed = cur != prev
    # Minecraft / loader versions from the server jar name in the root folder
    mc, loader = CFG["minecraft_version"], CFG["loader_version"]
    try:
        _, root = with_fallback(srcs, "list_root")
        for r in root:
            m = re.match(r"fabric-server-mc\.([\d.]+)-loader\.([\d.]+)-launcher", r["path"])
            if m:
                mc, loader = m.group(1), m.group(2)
    except Exception as e:
        log("root listing failed, keeping configured versions:", e)
    if (mc, loader) != (pack.get("minecraft_version", mc), pack.get("loader_version", loader)):
        changed = True
    output("changed", str(bool(changed or args.force)).lower())
    if not (changed or args.force):
        log("no change on the server")
        return
    to_fetch = [p for p, s in cur.items() if state["files"].get(p, {}).get("size") != s or "sha1" not in state["files"].get(p, {})]
    total = sum(cur[p] for p in to_fetch)
    bps = (sorted(x["bps"] for x in speed["samples"][-20:])[len(speed["samples"][-20:]) // 2] if speed["samples"] else 5_000_000)
    eta = int(total / max(bps, 1)) + 60  # + build/release/deploy overhead
    large = total >= CFG["large_update_bytes"]
    status = {"updating": True, "started_at": now_iso(), "bytes_to_download": total,
              "measured_bps": int(bps), "eta_seconds": eta, "large": large, "files": len(to_fetch)}
    output("large", str(large).lower())
    if args.status_only:
        jsave("status.json", status)
        return

    # ---- download changed jars (hash cache for unchanged ones)
    blobs = {}
    for p in sorted(to_fetch):
        t0 = time.time()
        s, b = with_fallback(srcs, "download", "mods/" + p)
        dtm = max(time.time() - t0, 0.001)
        if len(b) != cur[p]:
            raise RuntimeError(f"size mismatch for {p}: {len(b)} != {cur[p]}")
        speed["samples"].append({"at": now_iso(), "bytes": len(b), "seconds": round(dtm, 3), "bps": int(len(b) / dtm), "source": s.name})
        log(f"downloaded {p} via {s.name} ({len(b)} B, {len(b)/dtm/1e6:.1f} MB/s)")
        blobs[p] = b
    speed["samples"] = speed["samples"][-50:]

    files = {}
    for p, size in cur.items():
        if p in blobs:
            b = blobs[p]
            files[p] = {"size": size, "sha1": hashlib.sha1(b).hexdigest(), "sha512": hashlib.sha512(b).hexdigest()}
        else:
            files[p] = state["files"][p]
    vers, projs = modrinth_lookup([f["sha1"] for f in files.values()])

    # ---- build mod records
    old_mods = {m["file_name"]: m for m in jload("mods.json", {"mods": []})["mods"]}
    mods, wiki = [], []
    icons_dir = os.path.join(DATA, "icons"); tex_dir = os.path.join(DATA, "textures")
    os.makedirs(icons_dir, exist_ok=True); os.makedirs(tex_dir, exist_ok=True)
    for p in sorted(files):
        f = files[p]
        need_jar = p in blobs
        rec = dict(old_mods.get(p, {})) if not need_jar else {}
        rec.update({"file_name": p, "size_bytes": f["size"], "sha1": f["sha1"], "sha512": f["sha512"]})
        if need_jar:
            z = zipfile.ZipFile(io.BytesIO(blobs[p]))
            fmj = read_fmj(z)
            key = fmj.get("id") or re.sub(r"[-_.]?\d.*$", "", p[:-4])
            rec.update({"mod_id": key, "name": fmj.get("name") or key, "version": str(fmj.get("version", "?")),
                        "jar_description": fmj.get("description", ""), "license": lic_str(fmj.get("license")),
                        "authors": [a if isinstance(a, str) else a.get("name", "") for a in fmj.get("authors", [])],
                        "jar_environment": fmj.get("environment", "*"),
                        "homepage": (fmj.get("contact") or {}).get("homepage")})
            icon = fmj.get("icon")
            if isinstance(icon, dict):
                icon = icon.get(max(icon, key=lambda k: int(k))) if icon else None
            rec["local_icon"] = None
            if icon:
                try:
                    with open(os.path.join(icons_dir, key + ".png"), "wb") as o:
                        o.write(z.read(icon))
                    rec["local_icon"] = f"data/icons/{key}.png"
                except KeyError:
                    pass
            lang, tex = jar_assets(blobs[p], mc)
            ents = wiki_entries(key, lang, tex)
            rec["wiki"] = []
            for e in ents:
                t = e.pop("_tex")
                if t:
                    fn = e["id"].replace(":", "__").replace("/", "_") + ".png"
                    with open(os.path.join(tex_dir, fn), "wb") as o:
                        o.write(t)
                    e["texture"] = "data/textures/" + fn
                rec["wiki"].append(e)
        v = vers.get(f["sha1"])
        if v:
            pr = projs.get(v["project_id"], {})
            fobj = next((x for x in v["files"] if x["hashes"].get("sha1") == f["sha1"]), v["files"][0])
            rec.update({"source": "modrinth", "modrinth_project_id": v["project_id"], "modrinth_version_id": v["id"],
                        "modrinth_slug": pr.get("slug"), "name": pr.get("title") or rec.get("name"),
                        "version_number": v.get("version_number"), "description": pr.get("description"),
                        "icon": pr.get("icon_url") or rec.get("local_icon"), "client_side": pr.get("client_side"),
                        "server_side": pr.get("server_side"), "download_url": fobj["url"],
                        "categories": pr.get("categories", []),
                        "modrinth_license": (pr.get("license") or {}).get("id"),
                        "page_url": f"https://modrinth.com/mod/{pr.get('slug')}"})
        else:
            redist = is_redistributable(rec.get("license"))
            rec.update({"source": "overrides" if redist else "manual", "description": rec.get("jar_description"),
                        "icon": rec.get("local_icon"), "download_url": None, "client_side": None, "server_side": None,
                        "version_number": rec.get("version"), "page_url": rec.get("homepage")})
        note = NOTES.get(rec.get("mod_id"), {})
        rec["description_fr"] = note.get("fr")
        if note.get("manual_url"):
            rec["manual_url"] = note["manual_url"]
        rec["client_only"] = rec.get("jar_environment") == "client" or rec.get("server_side") == "unsupported"
        rec["in_mrpack"] = rec["source"] in ("modrinth", "overrides")
        if need_jar and rec["source"] == "overrides":
            rec["_blob"] = blobs[p]
        mods.append(rec)

    # ---- diff for changelog
    def ident(m):
        return m.get("modrinth_project_id") or m.get("mod_id")
    old_by = {ident(m): m for m in old_mods.values()}
    new_by = {ident(m): m for m in mods}
    added = [new_by[k]["name"] + " " + str(new_by[k].get("version")) for k in new_by if k not in old_by]
    removed = [old_by[k]["name"] + " " + str(old_by[k].get("version")) for k in old_by if k not in new_by]
    updated = [f"{new_by[k]['name']} {old_by[k].get('version')} → {new_by[k].get('version')}"
               for k in new_by if k in old_by and old_by[k].get("sha1") != new_by[k].get("sha1")]
    first = not pack.get("version")
    if first:
        version = "1.0.0"
    elif added or removed or (mc, loader) != (pack.get("minecraft_version"), pack.get("loader_version")):
        version = bump(pack["version"], "minor")
    elif updated or args.force:
        version = bump(pack["version"], "patch")
    else:
        version = pack["version"]

    # ---- build .mrpack
    index = {"formatVersion": 1, "game": "minecraft", "versionId": version, "name": CFG["name"],
             "summary": CFG["summary"], "files": [],
             "dependencies": {"minecraft": mc, "fabric-loader": loader}}
    mpath = os.path.join(args.out, CFG["asset_name"])
    with zipfile.ZipFile(mpath, "w", zipfile.ZIP_DEFLATED) as zf:
        for m in mods:
            env = {"client": "required", "server": "unsupported" if m["client_only"] else "required"}
            if m["source"] == "modrinth":
                index["files"].append({"path": "mods/" + m["file_name"], "hashes": {"sha1": m["sha1"], "sha512": m["sha512"]},
                                       "env": env, "downloads": [m["download_url"]], "fileSize": m["size_bytes"]})
            elif m["source"] == "overrides":
                blob = m.pop("_blob", None)
                if blob is None:
                    _, blob = with_fallback(srcs, "download", "mods/" + m["file_name"])
                zf.writestr(("client-overrides/" if m["client_only"] else "overrides/") + "mods/" + m["file_name"], blob)
        zf.writestr("modrinth.index.json", json.dumps(index, indent=2))
    for m in mods:
        m.pop("_blob", None)
    with open(mpath, "rb") as fh:
        mp_sha = hashlib.sha256(fh.read()).hexdigest()
    mp_size = os.path.getsize(mpath)

    ts = now_iso()
    tag = "v" + version
    rel_url = f"https://github.com/{CFG['repo']}/releases/tag/{tag}"
    dl_url = f"https://github.com/{CFG['repo']}/releases/download/{tag}/{CFG['asset_name']}"
    new_pack = {"name": CFG["name"], "version": version, "tag": tag, "minecraft_version": mc, "loader": "fabric",
                "loader_version": loader, "java": CFG["java"], "server_address": CFG["server_address"],
                "server_host": CFG["server_host"], "server_port": CFG["server_port"], "voice_chat_port": CFG["voice_chat_port"],
                "updated_at": ts, "release_url": rel_url, "download_url": dl_url, "mrpack_size": mp_size,
                "mrpack_sha256": mp_sha, "mod_count": len(mods),
                "mods_in_mrpack": sum(1 for m in mods if m["in_mrpack"]),
                "manual_mods": [m["name"] for m in mods if m["source"] == "manual"], "source": src.name}
    jsave("pack.json", new_pack)
    jsave("mods.json", {"updated_at": ts, "minecraft_version": mc, "loader_version": loader, "mods": mods})
    wiki = [dict(e, mod_name=m["name"]) for m in mods for e in m.get("wiki", [])]
    jsave("wiki.json", {"updated_at": ts, "entries": wiki})
    ch = jload("changelog.json", {"entries": []})
    entry = {"version": version, "date": ts, "added": added, "removed": removed, "updated": updated,
             "release_url": rel_url, "note": "Première version du modpack." if first else None}
    if not first and not (added or removed or updated):
        entry["note"] = f"Minecraft {mc} / Fabric Loader {loader}." if (mc, loader) != (pack.get("minecraft_version"), pack.get("loader_version")) else "Reconstruction du pack."
    ch["entries"].insert(0, entry)
    jsave("changelog.json", ch)
    jsave("state.json", {"files": files, "checked_at": ts})
    jsave("speed.json", speed)
    jsave("status.json", {"updating": False, "finished_at": ts, "version": version})
    runlog["entries"].insert(0, {"at": ts, "version": version, "source": src.name, "downloaded_files": len(to_fetch),
                                 "downloaded_bytes": total, "added": added, "removed": removed, "updated": updated})
    runlog["entries"] = runlog["entries"][:200]
    jsave("update-log.json", runlog)
    with open(os.path.join(args.out, "release-notes.md"), "w") as o:
        o.write(f"## {CFG['name']} {version}\n\nMinecraft {mc} · Fabric Loader {loader}\n\n")
        for lbl, lst in (("Ajoutés", added), ("Retirés", removed), ("Mis à jour", updated)):
            if lst:
                o.write(f"**{lbl}**\n" + "".join(f"- {x}\n" for x in lst) + "\n")
        manual = [m for m in mods if m["source"] == "manual"]
        if manual:
            o.write("**À installer à la main** (licence « tous droits réservés », non inclus dans le pack) :\n")
            o.write("".join(f"- {m['name']} {m.get('version')}\n" for m in manual) + "\n")
        o.write(f"Serveur : `{CFG['server_address']}`\n")
    output("version", version)
    output("tag", tag)
    output("built", "true")
    log(f"built {mpath} ({mp_size} B) version {version}; added={added} removed={removed} updated={updated}")


if __name__ == "__main__":
    main()
