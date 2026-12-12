const CATS = ["Elektronikk","Møbler","Hvitevarer","Klær og sko","Smykker og klokker","Kunst og interiør","Sport og fritid","Verktøy","Kjøkkenutstyr","Instrumenter","Bøker og media","Kjøretøy","Annet"];
const CONDS = ["Ny","Som ny","Pent brukt","Brukt","Slitt"];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const kr = (n) => new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 }).format(n || 0) + " kr";
const EMPTY_DROP = $("dropIn").innerHTML;

$("f_cat").innerHTML = CATS.map((c) => `<option>${c}</option>`).join("");
$("fc").innerHTML += CATS.map((c) => `<option>${c}</option>`).join("");

// --- Lokal lagring i IndexedDB (brukes når du ikke er logget inn) ---
const localStore = (() => {
  let dbp;
  const open = () => dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("eiendelsregister", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("items", { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction("items", mode);
      const req = fn(t.objectStore("items"));
      t.oncomplete = () => res(req?.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    all: () => tx("readonly", (s) => s.getAll()),
    put: (it) => tx("readwrite", (s) => s.put(it)),
    del: (id) => tx("readwrite", (s) => s.delete(id)),
  };
})();

// --- Skylagring i Supabase (når du er logget inn) ---
const FIELDS = "id,navn,kategori,merke,verdi,tilstand,rom,aar,beskrivelse,bilde,lagret";
const cloudStore = (sb) => ({
  all: async () => { const { data, error } = await sb.from("items").select(FIELDS).order("lagret", { ascending: false }); if (error) throw error; return data; },
  put: async (it) => { const { error } = await sb.from("items").upsert(it); if (error) throw error; },
  del: async (id) => { const { error } = await sb.from("items").delete().eq("id", id); if (error) throw error; },
});

let sb = null, session = null, store = localStore;
let img = null, thumb = null, items = [];
const PW_KEY = "eiendeler-passord";
const getPw = () => { try { return localStorage.getItem(PW_KEY) || ""; } catch { return ""; } };
$("pw").onsubmit = (e) => {
  e.preventDefault();
  try { localStorage.setItem(PW_KEY, $("pw_in").value); } catch {}
  $("pw").hidden = true; $("pw_in").value = "";
  st(img ? "Passord lagret. Trykk «Gjenkjenn med KI» igjen." : "Passord lagret.");
};
const st = (t, e) => { $("st").textContent = t; $("st").className = "status" + (e ? " err" : ""); };

function scale(file, max, q) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const r = Math.min(1, max / Math.max(im.width, im.height));
      const c = document.createElement("canvas");
      c.width = Math.round(im.width * r); c.height = Math.round(im.height * r);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u);
      res(c.toDataURL("image/jpeg", q));
    };
    im.onerror = rej;
    im.src = u;
  });
}

async function pick(file) {
  if (!file || !file.type.startsWith("image/")) { st("Velg en bildefil.", 1); return; }
  try {
    img = await scale(file, 1280, 0.85);
    thumb = await scale(file, 240, 0.7);
    $("dropIn").innerHTML = `<img alt="Valgt bilde" src="${img}">`;
    $("go").disabled = false;
    st("Bildet er klart. Trykk «Gjenkjenn med KI».");
  } catch { st("Klarte ikke å lese bildet.", 1); }
}

function reset() {
  img = thumb = null;
  $("file").value = ""; $("fm").hidden = true; $("fm").reset();
  $("go").disabled = true; st(""); $("dropIn").innerHTML = EMPTY_DROP;
}

function showForm(r) {
  $("fm").hidden = false;
  $("f_name").value = r.navn || "";
  $("f_cat").value = CATS.includes(r.kategori) ? r.kategori : "Annet";
  $("f_brand").value = [r.merke, r.modell].filter(Boolean).join(" ");
  $("f_value").value = r.verdi_nok ? Math.round(r.verdi_nok) : "";
  $("f_cond").value = CONDS.includes(r.tilstand) ? r.tilstand : "Brukt";
  $("f_desc").value = r.beskrivelse || "";
  $("conf").textContent = r.sikkerhet != null
    ? `KI-sikkerhet: ${Math.round(r.sikkerhet * 100)} %. Verdien er et grovt anslag for brukt pris i Norge. Sjekk og rett før du lagrer.`
    : "";
}

$("drop").onclick = () => $("file").click();
$("drop").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("file").click(); } };
$("file").onchange = (e) => pick(e.target.files[0]);
$("drop").ondragover = (e) => { e.preventDefault(); $("drop").classList.add("over"); };
$("drop").ondragleave = () => $("drop").classList.remove("over");
$("drop").ondrop = (e) => { e.preventDefault(); $("drop").classList.remove("over"); pick(e.dataTransfer.files[0]); };
$("reset").onclick = reset;

$("go").onclick = async () => {
  if (!img) return;
  $("go").disabled = true; st("Analyserer bildet …");
  try {
    const res = await fetch("api/identify", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-app-password": encodeURIComponent(getPw()),
        ...(session && { authorization: `Bearer ${session.access_token}` }),
      },
      body: JSON.stringify({ image: img.split(",")[1], mediaType: "image/jpeg" }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      if (sb && !session) { st("Logg inn først (under «Mine eiendeler»).", 1); $("l_email").focus(); return; }
      $("pw").hidden = false; $("pw_in").focus(); st("Skriv inn passordet for appen først.", 1); return;
    }
    if (!res.ok) throw new Error(data.error || "Gjenkjenningen feilet.");
    showForm(data); st("Forslag klart. Sjekk feltene og lagre.");
  } catch (e) {
    st((navigator.onLine ? e.message : "Du er frakoblet.") + " Du kan fylle inn feltene selv.", 1);
    showForm({});
  } finally { $("go").disabled = !img; }
};

$("fm").onsubmit = async (e) => {
  e.preventDefault();
  const it = {
    id: crypto.randomUUID(),
    navn: $("f_name").value.trim(), kategori: $("f_cat").value, merke: $("f_brand").value.trim(),
    verdi: +$("f_value").value || 0, tilstand: $("f_cond").value, rom: $("f_room").value.trim(),
    aar: +$("f_year").value || null, beskrivelse: $("f_desc").value.trim(),
    bilde: thumb || "", lagret: new Date().toISOString(),
  };
  if (!it.navn) return;
  try { await store.put(it); items.unshift(it); render(); reset(); st(`«${it.navn}» er lagret.`); }
  catch { st("Kunne ikke lagre. Prøv igjen.", 1); }
};

function render() {
  const q = $("q").value.toLowerCase(), fc = $("fc").value;
  const tot = items.reduce((s, i) => s + (i.verdi || 0), 0);
  $("tot").textContent = kr(tot); $("cnt").textContent = items.length;
  const by = {};
  items.forEach((i) => by[i.kategori] = (by[i.kategori] || 0) + (i.verdi || 0));
  const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5);
  $("cats").innerHTML = tot ? top.map(([c, v]) => `<div>${esc(c)} · ${kr(v)}<div class="bar"><i style="width:${(v / tot * 100).toFixed(1)}%"></i></div></div>`).join("") : "";
  const vis = items.filter((i) => (!fc || i.kategori === fc) && (!q || [i.navn, i.merke, i.rom, i.beskrivelse, i.kategori].join(" ").toLowerCase().includes(q)));
  $("list").innerHTML = vis.length ? vis.map((i) => `<li class="it">${i.bilde?.startsWith("data:image/") ? `<img alt="" src="${esc(i.bilde)}">` : `<div class="ph"></div>`}<div><div class="nm">${esc(i.navn)}</div><div class="meta">${esc([i.kategori, i.merke, i.tilstand, i.rom].filter(Boolean).join(" · "))}</div>${i.beskrivelse ? `<div class="meta">${esc(i.beskrivelse)}</div>` : ""}</div><div class="val">${kr(i.verdi)}<button data-del="${esc(i.id)}" aria-label="Slett ${esc(i.navn)}">Slett</button></div></li>`).join("")
    : `<li class="empty">${items.length ? "Ingen treff." : "Ingen eiendeler ennå. Ta et bilde for å starte."}</li>`;
}

$("list").onclick = async (e) => {
  const b = e.target.closest("[data-del]");
  if (!b) return;
  if (!b.dataset.c) { b.dataset.c = 1; b.textContent = "Bekreft"; return; }
  await store.del(b.dataset.del);
  items = items.filter((i) => i.id !== b.dataset.del); render();
};
$("q").oninput = render; $("fc").onchange = render;

$("csv").onclick = () => {
  const h = ["Navn","Kategori","Merke/modell","Tilstand","Rom","Kjøpsår","Verdi (kr)","Beskrivelse","Lagret"];
  const rows = items.map((i) => [i.navn, i.kategori, i.merke, i.tilstand, i.rom, i.aar || "", i.verdi, i.beskrivelse, (i.lagret || "").slice(0, 10)]);
  const csv = "﻿" + [h, ...rows].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `eiendeler-${new Date().toLocaleDateString("sv")}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

async function load() {
  try {
    items = (await store.all()).sort((a, b) => b.lagret.localeCompare(a.lagret));
    $("where").textContent = session
      ? "Lagres på brukeren din og synkes mellom enhetene dine."
      : "Lagres bare på denne enheten. Last ned CSV jevnlig som sikkerhetskopi.";
  } catch {
    items = [];
    $("where").textContent = "Fikk ikke hentet listen. Sjekk nettet og prøv igjen.";
  }
  render();
  updateAccount();
}

async function updateAccount() {
  if (!sb) return;
  $("acct").hidden = false;
  $("login").hidden = !!session;
  $("acctBtns").hidden = !session;
  $("acctTxt").textContent = session
    ? `Innlogget som ${session.user.email}.`
    : "Logg inn for å lagre listen på brukeren din, så finner du den igjen på alle enheter.";
  $("migrate").hidden = true;
  if (session) {
    const local = await localStore.all().catch(() => []);
    if (local.length) {
      $("migrate").hidden = false;
      $("migrate").textContent = `Flytt ${local.length} lokale eiendeler hit`;
    }
  }
}

$("login").onsubmit = async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $("l_email").value.trim(), password: $("l_pw").value });
  if (error) $("acctTxt").textContent = error.message === "Invalid login credentials" ? "Feil e-post eller passord." : `Kunne ikke logge inn: ${error.message}`;
};
$("l_up").onclick = async () => {
  if (!$("login").reportValidity()) return;
  const { data, error } = await sb.auth.signUp({ email: $("l_email").value.trim(), password: $("l_pw").value, options: { emailRedirectTo: location.origin + location.pathname } });
  if (error) { $("acctTxt").textContent = `Kunne ikke opprette konto: ${error.message}`; return; }
  if (!data.session) $("acctTxt").textContent = "Sjekk e-posten din og trykk på lenken for å bekrefte kontoen. Logg så inn her.";
};
$("logout").onclick = () => sb.auth.signOut();
$("migrate").onclick = async () => {
  $("migrate").disabled = true;
  try {
    const local = await localStore.all();
    for (const it of local) { await store.put(it); await localStore.del(it.id); }
    await load();
  } catch { $("acctTxt").textContent = "Flyttingen stoppet. Det som ikke ble flyttet ligger fortsatt lokalt, så du kan prøve igjen."; }
  finally { $("migrate").disabled = false; }
};

async function start() {
  try {
    const cfg = await fetch("api/config").then((r) => r.json());
    if (cfg.supabaseUrl && window.supabase) {
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
      session = (await sb.auth.getSession()).data.session;
      store = session ? cloudStore(sb) : localStore;
      sb.auth.onAuthStateChange((_ev, s) => {
        const changed = (s?.user?.id) !== (session?.user?.id);
        session = s; store = s ? cloudStore(sb) : localStore;
        if (changed) load();
      });
    }
  } catch { /* uten nett eller uten Supabase: bruk lokal lagring */ }
  load();
}
start();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
