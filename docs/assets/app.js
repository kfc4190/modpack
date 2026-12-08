"use strict";
const REPO = "kfc4190/modpack";
const S = {};
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (iso, withTime = true) => iso ? new Intl.DateTimeFormat("fr-BE", { timeZone: "Europe/Brussels", dateStyle: "long", ...(withTime ? { timeStyle: "short" } : {}) }).format(new Date(iso)) + (withTime ? " (heure de Bruxelles)" : "") : "—";
const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; if (s < 90) return "à l'instant"; if (s < 3600) return `il y a ${Math.round(s / 60)} min`; if (s < 86400) return `il y a ${Math.round(s / 3600)} h`; return `il y a ${Math.round(s / 86400)} j`; };
const mb = (b) => (b / 1e6).toFixed(1).replace(".", ",") + " Mo";
const icon = (m, cls = "icon") => m && m.icon ? `<img class="${cls}" src="${esc(m.icon)}" alt="" loading="lazy">` : `<img class="${cls}" src="assets/favicon.png" alt="">`;
const slug = (m) => encodeURIComponent(m.mod_id);

async function j(path) { const r = await fetch(path + "?t=" + Date.now()); if (!r.ok) throw new Error(path); return r.json(); }

function toast(t) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 1800); }
function copyIP() { navigator.clipboard.writeText(S.pack.server_address).then(() => toast("Adresse copiée !"), () => toast(S.pack.server_address)); }

function openJoin() {
  const n = $("#tpl-join").content.cloneNode(true);
  n.querySelectorAll(".ip").forEach((e) => (e.textContent = S.pack.server_address));
  n.querySelectorAll(".dl-link").forEach((e) => { e.href = S.pack.download_url; e.textContent = `Modpack.mrpack (v${S.pack.version})`; });
  const man = S.mods.filter((m) => m.source === "manual");
  if (man.length) { const st = n.querySelector(".manual-step"); st.hidden = false; st.querySelector(".manual-list").innerHTML = man.map((m) => `<b>${esc(m.name)} ${esc(m.version)}</b>${m.manual_url ? ` (<a href="${esc(m.manual_url)}" target="_blank" rel="noopener">source</a>)` : ""}`).join(", "); }
  document.body.append(n);
  const back = document.body.lastElementChild;
  back.addEventListener("click", (e) => { if (e.target.closest(".copy-ip")) copyIP(); if (e.target.hasAttribute("data-close")) back.remove(); });
}

function modTags(m) {
  const t = [];
  if (m.source === "modrinth") t.push(`<span class="tag ok">Inclus</span>`);
  if (m.source === "overrides") t.push(`<span class="tag ok">Inclus (fichier)</span>`);
  if (m.source === "manual") t.push(`<span class="tag warn">À installer à la main</span>`);
  if (m.client_only) t.push(`<span class="tag cl">Client uniquement</span>`);
  return `<div class="tags">${t.join("")}</div>`;
}

function home() {
  const p = S.pack, last = S.changelog[0];
  return `<section class="hero">
    <div class="panel intro">
      <h1>MODPACK</h1>
      <p class="lead">Le serveur Minecraft entre potes. Installe le modpack en un clic, colle l'adresse et c'est parti.</p>
      <div class="stats">
        <div class="stat"><div class="k">Minecraft</div><div class="v">${esc(p.minecraft_version)}</div></div>
        <div class="stat"><div class="k">Modpack</div><div class="v">v${esc(p.version)}</div></div>
        <div class="stat"><div class="k">Fabric Loader</div><div class="v">${esc(p.loader_version)}</div></div>
        <div class="stat"><div class="k">Mods</div><div class="v">${p.mod_count}</div></div>
      </div>
      <div class="k muted" style="font-family:var(--px);font-size:12px">ADRESSE DU SERVEUR</div>
      <div class="ip-row"><code class="ip big">${esc(p.server_address)}</code><button class="btn small" data-act="copy">Copier</button></div>
      <div class="btns"><button class="btn green" data-act="join">▶ Rejoindre</button><a class="btn" href="${esc(p.download_url)}">Télécharger le pack</a></div>
    </div>
    <div class="panel">
      <h2>Dernière mise à jour</h2>
      <p><b>v${esc(last.version)}</b> · ${fmtDate(last.date)}<br><span class="muted">${ago(last.date)}</span></p>
      ${changeBody(last, 6)}
      <p><a href="#/changelog">Tout le changelog →</a></p>
      <h3 style="margin-top:18px">Infos utiles</h3>
      <ul><li>Java ${esc(p.java)} (fourni par le launcher)</li><li>Chat vocal : port UDP ${esc(p.voice_chat_port)}, touche <b>V</b></li><li>Le pack se met à jour tout seul quand les mods du serveur changent.</li></ul>
    </div>
  </section>
  <section class="section panel"><h2>Les mods</h2><div class="grid">${S.mods.map(modCard).join("")}</div></section>`;
}

const modCard = (m) => `<a class="panel mod" href="#/wiki/mod/${slug(m)}">${icon(m)}<div><b>${esc(m.name)}</b><span class="muted">${esc(m.version)}</span>${modTags(m)}</div></a>`;

function changeBody(c, max = 99) {
  const li = (arr, cls, sym) => arr.slice(0, max).map((x) => `<li class="${cls}">${sym} ${esc(x)}</li>`).join("");
  const parts = li(c.added, "plus", "+") + li(c.removed, "minus", "−") + li(c.updated, "up", "↻");
  return (c.note ? `<p class="muted">${esc(c.note)}</p>` : "") + (parts ? `<ul style="list-style:none;padding-left:0">${parts}</ul>` : "");
}

function modpack() {
  const p = S.pack, man = S.mods.filter((m) => m.source === "manual");
  return `<div class="panel"><h1>Modpack v${esc(p.version)}</h1>
    <p>Minecraft <b>${esc(p.minecraft_version)}</b> · Fabric Loader <b>${esc(p.loader_version)}</b> · ${p.mods_in_mrpack} mods dans le pack · fichier de ${(p.mrpack_size / 1024).toFixed(1).replace(".", ",")} Ko (les mods sont téléchargés depuis Modrinth à l'import).</p>
    <p>Dernière mise à jour : <b>${fmtDate(p.updated_at)}</b> (${ago(p.updated_at)}).</p>
    <div class="btns"><a class="btn green" href="${esc(p.download_url)}">Modpack.mrpack</a><a class="btn" href="${esc(p.release_url)}">Page de la release</a><button class="btn" data-act="join">Comment l'installer</button></div>
    ${man.length ? `<p style="margin-top:16px"><span class="tag warn">Attention</span> ${man.map((m) => `<b>${esc(m.name)}</b>`).join(" et ")} ne sont pas dans le pack : leur auteur n'autorise pas la redistribution. Récupère-les auprès de l'auteur (${man.map((m) => m.manual_url ? `<a href="${esc(m.manual_url)}" target="_blank" rel="noopener">${esc(m.name)}</a>` : esc(m.name)).join(", ")}) et mets-les dans le dossier <code>mods</code>.</p>` : ""}
  </div>
  <div class="panel section"><h2>Liste des mods</h2><div style="overflow-x:auto"><table>
    <tr><th></th><th>Mod</th><th>Version</th><th>Côté</th><th>Licence</th><th>Statut</th></tr>
    ${S.mods.map((m) => `<tr><td>${icon(m)}</td><td><a href="#/wiki/mod/${slug(m)}">${esc(m.name)}</a><br><span class="muted">${esc((m.authors || []).join(", "))}</span></td><td><code>${esc(m.version)}</code></td><td>${m.client_only ? "Client" : "Client + serveur"}</td><td>${esc(m.modrinth_license || m.license || "?")}</td><td>${modTags(m)}</td></tr>`).join("")}
  </table></div></div>`;
}

function changelog() {
  return `<div class="panel"><h1>Changelog</h1>${S.changelog.map((c) => `<div class="change"><h3>v${esc(c.version)} <span class="muted" style="font-size:13px">· ${fmtDate(c.date)}</span></h3>${changeBody(c)}${c.release_url ? `<a href="${esc(c.release_url)}">Release ${esc(c.version)}</a>` : ""}</div>`).join("")}</div>`;
}

function entryIcon(e) { return e.texture ? `<img class="icon" src="${esc(e.texture)}" alt="">` : `<img class="icon" src="assets/stone.png" alt="">`; }
const fixHint = (h) => esc(h).replace(/%s/g, "…");

function wiki(q = "") {
  const ql = q.trim().toLowerCase();
  const mods = S.mods.filter((m) => !ql || [m.name, m.description, m.description_fr, m.mod_id].join(" ").toLowerCase().includes(ql));
  const ents = S.wiki.filter((e) => !ql || [e.name, e.id, e.mod_name, ...(e.lore || [])].join(" ").toLowerCase().includes(ql));
  const kinds = [["item", "Objets"], ["bloc", "Blocs"], ["mob", "Mobs"]];
  return `<div class="panel"><h1>Wiki</h1>
    <input class="search" id="q" type="search" placeholder="Rechercher un mod, un objet, un bloc, un mob…" value="${esc(q)}" autocomplete="off">
    <h2>Mods <span class="muted">(${mods.length})</span></h2><div class="grid">${mods.map(modCard).join("") || `<p class="muted">Aucun mod trouvé.</p>`}</div>
    ${kinds.map(([k, label]) => { const l = ents.filter((e) => e.kind === k); return `<h2 class="section">${label} <span class="muted">(${l.length})</span></h2>` + (l.length ? `<div class="grid">${l.map((e) => `<a class="panel mod" href="#/wiki/entry/${encodeURIComponent(e.id)}">${entryIcon(e)}<div><b>${esc(e.name)}</b><span class="muted">${esc(e.mod_name)}</span></div></a>`).join("")}</div>` : `<p class="muted">${ql ? "Rien trouvé." : k === "mob" ? "Aucun mob ajouté par les mods actuels." : "Aucun."}</p>`); }).join("")}
  </div>`;
}

function modPage(id) {
  const m = S.mods.find((x) => x.mod_id === id); if (!m) return notFound();
  const ents = S.wiki.filter((e) => e.mod === m.mod_id);
  return `<div class="crumbs"><a href="#/wiki">Wiki</a> › ${esc(m.name)}</div>
  <div class="panel"><div style="display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap">${icon(m, "icon lg")}<div style="flex:1;min-width:240px">
    <h1>${esc(m.name)}</h1>${modTags(m)}
    ${m.description_fr ? `<p class="lead">${esc(m.description_fr)}</p>` : ""}
    ${m.description ? `<p class="muted"><i>${esc(m.description)}</i></p>` : ""}
    <table><tr><th>Version</th><td><code>${esc(m.version)}</code></td></tr><tr><th>Auteur(s)</th><td>${esc((m.authors || []).join(", ") || "?")}</td></tr>
    <tr><th>Licence</th><td>${esc(m.modrinth_license || m.license || "?")}</td></tr><tr><th>Côté</th><td>${m.client_only ? "Client uniquement" : "Client + serveur"}</td></tr>
    <tr><th>Fichier</th><td><code>${esc(m.file_name)}</code></td></tr>
    ${m.page_url ? `<tr><th>Page</th><td><a href="${esc(m.page_url)}" target="_blank" rel="noopener">${esc(m.page_url)}</a></td></tr>` : ""}
    ${m.source === "manual" ? `<tr><th>Installation</th><td>Pas dans le pack (redistribution interdite). À récupérer auprès de l'auteur${m.manual_url ? ` : <a href="${esc(m.manual_url)}" target="_blank" rel="noopener">${esc(m.manual_url)}</a>` : ""}.</td></tr>` : ""}</table>
  </div></div></div>
  ${ents.length ? `<div class="panel section"><h2>Contenu ajouté (${ents.length})</h2><div class="grid">${ents.map((e) => `<a class="panel mod" href="#/wiki/entry/${encodeURIComponent(e.id)}">${entryIcon(e)}<div><span class="kind">${esc(e.kind)}</span><b>${esc(e.name)}</b></div></a>`).join("")}</div></div>` : ""}`;
}

function entryPage(id) {
  const e = S.wiki.find((x) => x.id === id); if (!e) return notFound();
  const m = S.mods.find((x) => x.mod_id === e.mod);
  return `<div class="crumbs"><a href="#/wiki">Wiki</a> › <a href="#/wiki/mod/${encodeURIComponent(e.mod)}">${esc(e.mod_name)}</a> › ${esc(e.name)}</div>
  <div class="panel"><div style="display:flex;gap:18px;flex-wrap:wrap">${e.texture ? `<img class="icon lg" src="${esc(e.texture)}" alt="">` : ""}<div>
  <span class="kind">${esc(e.kind)}</span><h1>${esc(e.name)}</h1>
  ${(e.lore || []).map((l) => `<p class="lore">${esc(l)}</p>`).join("")}
  ${e.hint ? `<p class="hint">${fixHint(e.hint)}</p>` : ""}
  <p class="muted">Identifiant : <code>${esc(e.id)}</code> · Mod : <a href="#/wiki/mod/${encodeURIComponent(e.mod)}">${esc(m ? m.name : e.mod)}</a></p>
  <p class="muted">En jeu : <code>/give @s ${esc(e.id)}</code> (si tu es opérateur).</p>
  </div></div></div>`;
}

const notFound = () => `<div class="panel"><h1>Introuvable</h1><p><a href="#/">Retour à l'accueil</a></p></div>`;

function render() {
  const h = location.hash.replace(/^#\/?/, "");
  const [a, b, c] = h.split("/").map(decodeURIComponent);
  let html;
  if (!a) html = home();
  else if (a === "modpack") html = modpack();
  else if (a === "changelog") html = changelog();
  else if (a === "wiki" && b === "mod") html = modPage(c);
  else if (a === "wiki" && b === "entry") html = entryPage(c);
  else if (a === "wiki") html = wiki(S.q || "");
  else html = notFound();
  $("#app").innerHTML = html;
  document.querySelectorAll("nav a").forEach((n) => n.classList.toggle("on", n.getAttribute("href") === "#/" + (a || "")));
  const q = $("#q");
  if (q) q.addEventListener("input", () => { S.q = q.value; const pos = q.selectionStart; render(); const nq = $("#q"); nq.focus(); nq.setSelectionRange(pos, pos); });
  if (!b) window.scrollTo(0, 0);
}

async function banner() {
  let st = null;
  try { const r = await fetch(`https://api.github.com/repos/${REPO}/contents/docs/data/status.json?ref=main`, { headers: { Accept: "application/vnd.github.raw+json" } }); if (r.ok) st = await r.json(); } catch (e) {}
  if (!st) try { st = await j("data/status.json"); } catch (e) {}
  const el = $("#banner");
  if (!st || !st.updating) { el.hidden = true; return; }
  const start = new Date(st.started_at).getTime(), end = start + st.eta_seconds * 1000;
  if (Date.now() - end > 2 * 3600 * 1000) { el.hidden = true; return; }
  const tick = () => {
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    const pct = Math.min(99, Math.round(100 * (Date.now() - start) / (end - start)));
    el.innerHTML = `⛏ Grosse mise à jour du pack en cours (${mb(st.bytes_to_download)} à récupérer à ~${mb(st.measured_bps)}/s) · prête dans ${left > 0 ? `~${Math.ceil(left / 60)} min` : "quelques instants"}. L'ancienne version reste téléchargeable en attendant.<div class="bar"><i style="width:${pct}%"></i></div>`;
  };
  el.hidden = false; tick(); setInterval(tick, 5000);
}

async function boot() {
  try {
    const [pack, mods, ch, wk] = await Promise.all([j("data/pack.json"), j("data/mods.json"), j("data/changelog.json"), j("data/wiki.json")]);
    Object.assign(S, { pack, mods: mods.mods, changelog: ch.entries, wiki: wk.entries });
  } catch (e) { $("#app").innerHTML = `<div class="panel"><h1>Le site se prépare</h1><p>Les données du modpack ne sont pas encore générées. Reviens dans quelques minutes.</p></div>`; return; }
  $("#foot-updated").textContent = "Pack mis à jour " + ago(S.pack.updated_at);
  document.addEventListener("click", (e) => { const t = e.target.closest("[data-act]"); if (!t) return; if (t.dataset.act === "join") openJoin(); if (t.dataset.act === "copy") copyIP(); });
  window.addEventListener("hashchange", render);
  render(); banner(); setInterval(banner, 60000);
}
boot();
