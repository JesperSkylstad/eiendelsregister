const CATS = ["Elektronikk","Møbler","Hvitevarer","Klær og sko","Smykker og klokker","Kunst og interiør","Sport og fritid","Verktøy","Kjøkkenutstyr","Instrumenter","Bøker og media","Kjøretøy","Annet"];
const CONDS = ["Ny","Som ny","Pent brukt","Brukt","Slitt"];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const kr = (n) => new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 }).format(n || 0) + " kr";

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
    receipt: async (id) => (await tx("readonly", (s) => s.get(id)))?.kvittering || null,
    del: (id) => tx("readwrite", (s) => s.delete(id)),
  };
})();

// --- Skylagring i Supabase (når du er logget inn) ---
const FIELDS = "id,navn,kategori,merke,verdi,tilstand,rom,aar,beskrivelse,bilde,lagret,utlan,eier,garanti_til,har_kvittering";
const cloudStore = (sb, uid) => ({
  // Bare egne ting her; andres utlånsting hentes for seg (lendable).
  all: async () => { const { data, error } = await sb.from("items").select(FIELDS).eq("user_id", uid).order("lagret", { ascending: false }); if (error) throw error; return data; },
  lendable: async () => { const { data, error } = await sb.from("items").select(FIELDS + ",user_id").eq("utlan", true).neq("user_id", uid).order("lagret", { ascending: false }); if (error) throw error; return data; },
  loans: async () => { const { data, error } = await sb.from("laan").select("*").order("opprettet", { ascending: false }); if (error) throw error; return data; },
  requestLoan: async (it, til) => { const { data, error } = await sb.from("laan").insert({ item_id: it.id, eier_id: it.user_id, eier_email: it.eier, navn: it.navn, til_dato: til || null }).select("id").single(); if (error) throw error; return data.id; },
  savePush: async (sub) => { const j = sub.toJSON(); const { error } = await sb.from("push_subs").upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }); if (error) throw error; },
  answerLoan: async (id, status) => { const { error } = await sb.from("laan").update({ status, besvart: new Date().toISOString() }).eq("id", id); if (error) throw error; },
  cancelLoan: async (id) => { const { error } = await sb.from("laan").delete().eq("id", id); if (error) throw error; },
  setLend: async (id, utlan) => { const { error } = await sb.from("items").update({ utlan }).eq("id", id); if (error) throw error; },
  put: async (it) => { const { har_kvittering, user_id, ...row } = it; const { error } = await sb.from("items").upsert(row); if (error) throw error; },
  receipt: async (id) => { const { data, error } = await sb.from("items").select("kvittering").eq("id", id).single(); if (error) throw error; return data.kvittering; },
  del: async (id) => { const { error } = await sb.from("items").delete().eq("id", id); if (error) throw error; },
});

let sb = null, session = null, store = localStore;
let items = [];
const PW_KEY = "eiendeler-passord";
const getPw = () => { try { return localStorage.getItem(PW_KEY) || ""; } catch { return ""; } };
$("pw").onsubmit = (e) => {
  e.preventDefault();
  try { localStorage.setItem(PW_KEY, $("pw_in").value); } catch {}
  $("pw").hidden = true; $("pw_in").value = "";
  st("Passord lagret. Ta bildet på nytt for å gjenkjenne.");
};
// Statusmeldinger vises som en liten boble nederst. Meldinger som slutter på «…» blir stående.
let stTimer;
const st = (t, e) => {
  $("st").textContent = t; $("st").className = "status toast" + (e ? " err" : "");
  clearTimeout(stTimer);
  if (t && !t.endsWith("…")) stTimer = setTimeout(() => { $("st").textContent = ""; }, e ? 7000 : 4000);
};
const opts = (list, sel) => list.map((c) => `<option${c === sel ? " selected" : ""}>${esc(c)}</option>`).join("");

// Bilder skaleres til maks 1092 px, så Claude ser dem i samme størrelse og rammene stemmer.
const MAX_EDGE = 1092;
function loadImage(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const r = Math.min(1, MAX_EDGE / Math.max(im.width, im.height));
      const c = document.createElement("canvas");
      c.width = Math.round(im.width * r); c.height = Math.round(im.height * r);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u);
      res(c);
    };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error("bilde")); };
    im.src = u;
  });
}

// Lager et lite utklipp rundt gjenstanden (eller hele bildet uten ramme).
function crop(canvas, b) {
  let x = 0, y = 0, w = canvas.width, h = canvas.height;
  if (b) {
    const px = (b.x2 - b.x1) * 0.08, py = (b.y2 - b.y1) * 0.08;
    x = Math.max(0, b.x1 - px); y = Math.max(0, b.y1 - py);
    w = Math.min(canvas.width, b.x2 + px) - x; h = Math.min(canvas.height, b.y2 + py) - y;
  }
  const r = Math.min(1, 400 / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * r)); c.height = Math.max(1, Math.round(h * r));
  c.getContext("2d").drawImage(canvas, x, y, w, h, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.7);
}

// --- Kandidater: det som er funnet og venter på å bli valgt ---
let cands = [];
let busy = 0;
const newId = () => crypto.randomUUID();

function addCand(c) { cands.push({ id: newId(), on: true, antall: 1, verdi: 0, kategori: "Annet", tilstand: "Brukt", ...c }); renderCands(); }

function renderCands() {
  $("found").hidden = cands.length === 0;
  const n = cands.filter((c) => c.on).length;
  $("fcount").textContent = `Fant ${cands.length} ting`;
  $("saveSel").textContent = n ? `Lagre ${n} valgte` : "Velg noe å lagre";
  $("saveSel").disabled = n === 0;
  $("selAll").textContent = n === cands.length ? "Velg ingen" : "Velg alle";
  $("cands").innerHTML = cands.map((c) => `<li class="cand${c.on ? "" : " off"}" data-id="${c.id}">
<input type="checkbox" data-f="on" ${c.on ? "checked" : ""} aria-label="Ta med ${esc(c.navn)}">
${c.bilde ? `<img alt="" src="${esc(c.bilde)}">` : `<div class="ph"></div>`}
<div class="fl">
<input class="nm2" data-f="navn" value="${esc(c.navn)}" placeholder="Hva er det?" aria-label="Navn">
<select data-f="kategori" aria-label="Kategori">${opts(CATS, c.kategori)}</select>
<input data-f="verdi" type="number" min="0" step="1" inputmode="numeric" value="${c.verdi || ""}" placeholder="kr" aria-label="Verdi i kr">
${c.sikkerhet != null && c.sikkerhet < 0.5 ? `<span class="why">Usikker gjenkjenning, sjekk navnet</span>` : ""}
<details><summary>Flere detaljer</summary><div class="fl">
<input data-f="merke" value="${esc(c.merke)}" placeholder="Merke og modell" aria-label="Merke og modell">
<input data-f="antall" type="number" min="1" step="1" inputmode="numeric" value="${c.antall}" aria-label="Antall">
<select data-f="tilstand" aria-label="Tilstand">${opts(CONDS, c.tilstand)}</select>
<input data-f="aar" type="number" min="1900" max="2100" inputmode="numeric" value="${c.aar || ""}" placeholder="Kjøpsår" aria-label="Kjøpsår">
<input data-f="rom" value="${esc(c.rom)}" placeholder="Rom (ellers «Rom for alle»)" aria-label="Rom" style="grid-column:1/-1">
<textarea data-f="beskrivelse" placeholder="Beskrivelse" aria-label="Beskrivelse" style="grid-column:1/-1">${esc(c.beskrivelse)}</textarea>
</div></details></div></li>`).join("");
}

// Endringer i et felt oppdaterer kandidaten uten å tegne listen på nytt (så fokus ikke forsvinner).
$("cands").addEventListener("input", (e) => {
  const li = e.target.closest(".cand"); const f = e.target.dataset.f;
  if (!li || !f) return;
  const c = cands.find((x) => x.id === li.dataset.id);
  if (f === "on") { c.on = e.target.checked; li.classList.toggle("off", !c.on); renderCandsHeader(); return; }
  c[f] = ["verdi", "antall", "aar"].includes(f) ? (e.target.value === "" ? null : +e.target.value) : e.target.value;
});
// Når navnet er rettet (feltet forlates), hentes ny pris og kategori for det nye navnet.
$("cands").addEventListener("change", async (e) => {
  if (e.target.dataset.f !== "navn") return;
  const li = e.target.closest(".cand");
  const c = cands.find((x) => x.id === li?.dataset.id);
  const navn = (c?.navn || "").trim();
  if (!c || !navn || navn === c.prisFor) return;
  c.prisFor = navn;
  const vf = li.querySelector("[data-f=verdi]");
  const old = vf.value; vf.value = ""; vf.placeholder = "Henter pris …";
  try {
    const res = await fetch("api/estimate", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ navn, merke: c.merke || null, tilstand: c.tilstand }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Fikk ikke hentet pris.");
    if (c.prisFor !== navn) return; // navnet ble endret igjen mens vi ventet
    c.verdi = data.verdi_nok; c.kategori = data.kategori;
    vf.value = c.verdi || "";
    const kf = li.querySelector("[data-f=kategori]"); if (kf) kf.value = c.kategori;
  } catch (err) {
    vf.value = old; st(err.message);
  } finally { vf.placeholder = "kr"; }
});
function renderCandsHeader() {
  const n = cands.filter((c) => c.on).length;
  $("saveSel").textContent = n ? `Lagre ${n} valgte` : "Velg noe å lagre";
  $("saveSel").disabled = n === 0;
  $("selAll").textContent = n === cands.length ? "Velg ingen" : "Velg alle";
}
$("selAll").onclick = () => { const all = cands.every((c) => c.on); cands.forEach((c) => c.on = !all); renderCands(); };
$("discard").onclick = () => { cands = []; renderCands(); st(""); };
$("manual").onclick = () => { addCand({ navn: "", on: true }); $("cands").lastElementChild?.querySelector("[data-f=navn]")?.focus(); };

function authHeaders() {
  return {
    "content-type": "application/json",
    "x-app-password": encodeURIComponent(getPw()),
    ...(session && { authorization: `Bearer ${session.access_token}` }),
  };
}

async function identifyCanvas(canvas) {
  const res = await fetch("api/identify", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ image: canvas.toDataURL("image/jpeg", 0.8).split(",")[1], mediaType: "image/jpeg", width: canvas.width, height: canvas.height, mode: getMode() }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { const e = new Error("auth"); e.auth = true; throw e; }
  if (res.status === 402) { const e = new Error("tom"); e.tom = true; throw e; }
  if (data.bilderIgjen != null) showCredits(data.bilderIgjen);
  if (!res.ok) throw new Error(data.error || "Gjenkjenningen feilet.");
  return data.gjenstander || [];
}

async function handleFiles(files) {
  files = [...files].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return;
  busy += files.length;
  let done = 0, found = 0, failed = 0, authStop = false, tomStop = false;
  const show = () => st(busy > 0 ? `Ser etter ting i ${files.length > 1 ? `${files.length - done} bilder` : "bildet"} …` : "");
  show();
  // Flere bilder gjenkjennes samtidig (tre om gangen), og hvert bilde viser funnene sine med en gang.
  const one = async (file) => {
    if (authStop || tomStop) { done++; busy--; return; }
    let canvas;
    try { canvas = await loadImage(file); } catch { failed++; done++; busy--; show(); return; }
    try {
      const list = await identifyCanvas(canvas);
      if (!list.length) addCand({ navn: "", bilde: crop(canvas), sikkerhet: 0 });
      for (const g of list) {
        addCand({
          navn: g.navn, prisFor: g.navn, antall: g.antall || 1, kategori: g.kategori, tilstand: g.tilstand,
          merke: [g.merke, g.modell].filter(Boolean).join(" "), verdi: g.verdi_nok, beskrivelse: g.beskrivelse,
          sikkerhet: g.sikkerhet, on: g.sikkerhet >= 0.4, bilde: crop(canvas, g.boks),
        });
        found++;
      }
    } catch (e) {
      failed++;
      if (e.auth) authStop = true; else if (e.tom) tomStop = true; else addCand({ navn: "", bilde: crop(canvas) });
    }
    done++; busy--; show();
  };
  const queue = [...files];
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => { while (queue.length) await one(queue.shift()); }));
  if (authStop) {
    if (sb && !session) { st("Logg inn først (under «Meg»), så kan du prøve igjen.", 1); showView("meg"); $("l_email").focus(); }
    else { $("pw").hidden = false; $("pw_in").focus(); st("Skriv inn passordet for appen først.", 1); }
    return;
  }
  if (tomStop) { st("Du er tom for bilder. Fyll på med Vipps under «Meg».", 1); showView("meg"); return; }
  if (failed && !found) st((navigator.onLine ? "Gjenkjenningen feilet." : "Du er frakoblet.") + " Bildet ligger under, så du kan fylle inn selv.", 1);
  else st(found ? `Fant ${found} ting. Fjern haken på det du ikke vil ha med, og trykk «Lagre».` : "Fant ingen tydelige eiendeler. Fyll inn selv eller prøv et nytt bilde.");
  $("found").scrollIntoView?.({ behavior: "smooth", block: "start" });
}

$("drop").onclick = () => $("file").click();
$("drop").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("file").click(); } };
$("cam").onclick = () => $("camfile").click();
$("pick").onclick = () => $("file").click();

// Én ting eller flere ting per bilde. «Én ting» er raskere. Valget huskes.
const MODE_KEY = "eiendeler-modus";
const getMode = () => { try { return localStorage.getItem(MODE_KEY) || "flere"; } catch { return "flere"; } };
function showMode() {
  const m = getMode();
  document.querySelectorAll("#mode [data-mode]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === m));
  $("modeHint").textContent = m === "en" ? "Raskest. Ta bilde av én ting om gangen." : "Finner alt i bildet, f.eks. en hel hylle eller et rom.";
}
$("mode").onclick = (e) => { const b = e.target.closest("[data-mode]"); if (!b) return; try { localStorage.setItem(MODE_KEY, b.dataset.mode); } catch {} showMode(); };
showMode();
$("file").onchange = (e) => { handleFiles(e.target.files); e.target.value = ""; };
$("camfile").onchange = (e) => { handleFiles(e.target.files); e.target.value = ""; };
$("drop").ondragover = (e) => { e.preventDefault(); $("drop").classList.add("over"); };
$("drop").ondragleave = () => $("drop").classList.remove("over");
$("drop").ondrop = (e) => { e.preventDefault(); $("drop").classList.remove("over"); handleFiles(e.dataTransfer.files); };

$("saveSel").onclick = async () => {
  const room = $("roomAll").value.trim();
  const sel = cands.filter((c) => c.on);
  if (!sel.length) return;
  $("saveSel").disabled = true;
  let saved = 0;
  const added = [];
  const now = Date.now();
  for (const [i, c] of sel.entries()) {
    const antall = Math.max(1, c.antall || 1);
    const it = {
      id: newId(),
      navn: ((c.navn || "").trim() || "Uten navn") + (antall > 1 ? ` (${antall} stk)` : ""),
      kategori: c.kategori, merke: (c.merke || "").trim(), verdi: Math.round((c.verdi || 0) * antall),
      tilstand: c.tilstand, rom: (c.rom || "").trim() || room, aar: c.aar || null,
      beskrivelse: (c.beskrivelse || "").trim(), bilde: c.bilde || "",
      lagret: new Date(now - i).toISOString(),
    };
    try { await store.put(it); added.push(it); cands = cands.filter((x) => x !== c); saved++; }
    catch { break; }
  }
  items = [...added, ...items];
  if (room) rememberRoom(room);
  render(); renderCands();
  st(saved === sel.length ? `${saved} ${saved === 1 ? "eiendel" : "eiendeler"} lagret.` : `Lagret ${saved} av ${sel.length}. Prøv igjen for resten.`, saved !== sel.length);
};

// Husker rom du har brukt, så de kan velges raskt neste gang.
const ROOMS_KEY = "eiendeler-rom";
const getRooms = () => { try { return JSON.parse(localStorage.getItem(ROOMS_KEY) || "[]"); } catch { return []; } };
function rememberRoom(r) { const list = [r, ...getRooms().filter((x) => x !== r)].slice(0, 12); try { localStorage.setItem(ROOMS_KEY, JSON.stringify(list)); } catch {} fillRooms(); }
function fillRooms() {
  const fromItems = items.map((i) => i.rom).filter(Boolean);
  const all = [...new Set([...getRooms(), ...fromItems])].slice(0, 20);
  $("rooms").innerHTML = all.map((r) => `<option value="${esc(r)}">`).join("");
  const chips = [...new Set([...all, ...DEFAULT_ROOMS])].slice(0, 14);
  const cur = $("roomAll").value.trim();
  $("roomChips").innerHTML = chips.map((r) => `<button type="button" data-room="${esc(r)}" aria-pressed="${r === cur}">${esc(r)}</button>`).join("");
}
const DEFAULT_ROOMS = ["Stue", "Kjøkken", "Soverom", "Bad", "Gang", "Kontor", "Bod", "Garasje"];
$("roomChips").onclick = (e) => {
  const b = e.target.closest("[data-room]"); if (!b) return;
  $("roomAll").value = b.getAttribute("aria-pressed") === "true" ? "" : b.dataset.room;
  fillRooms();
};
$("roomAll").oninput = () => fillRooms();

let editing = null;
const today = () => new Date().toLocaleDateString("sv");
const hasRec = (i) => !!(i.har_kvittering || i.kvittering);
function warranty(i) {
  if (!i.garanti_til) return "";
  const days = (new Date(i.garanti_til) - new Date(today())) / 864e5;
  const d = new Date(i.garanti_til).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" });
  if (days < 0) return `<div class="meta">Garantien gikk ut ${d}</div>`;
  if (days <= 60) return `<div class="meta warn">Garantien går ut ${d}</div>`;
  return `<div class="meta">Garanti til ${d}</div>`;
}
function itemRow(i) {
  const l = loans.find((x) => x.item_id === i.id && x.status === "godkjent");
  const days = i.garanti_til ? (new Date(i.garanti_til) - new Date(today())) / 864e5 : null;
  const tags = [
    l ? `<span class="tag out">Utlånt til ${who(l.laaner_email)}</span>` : i.utlan ? `<span class="tag lend">Til utlån</span>` : "",
    days != null && days >= 0 && days <= 60 ? `<span class="tag warn">Garanti går ut</span>` : "",
  ].join("");
  return `<li class="card" data-edit="${esc(i.id)}" tabindex="0" aria-label="${esc(i.navn)}, ${kr(i.verdi)}. Trykk for å endre.">${thumb(i.bilde)}<div class="tags">${tags}</div><div class="cb"><div class="nm">${esc(i.navn)}</div><div class="meta">${esc(i.rom || i.kategori || "")}</div><div class="cv">${kr(i.verdi)}</div></div></li>`;
}
function editRow(i) {
  return `<li class="ed" data-id="${esc(i.id)}"><form id="edf" class="edf">
<label class="w2">Navn<input name="navn" value="${esc(i.navn)}" required></label>
<label>Kategori<select name="kategori">${opts(CATS, i.kategori)}</select></label>
<label>Verdi (kr)<span class="inl"><input name="verdi" type="number" min="0" step="1" inputmode="numeric" value="${i.verdi ?? ""}"><button type="button" id="edPrice">Ny pris</button></span></label>
<label>Merke og modell<input name="merke" value="${esc(i.merke)}"></label>
<label>Tilstand<select name="tilstand">${opts(CONDS, i.tilstand || "Brukt")}</select></label>
<label>Rom<input name="rom" value="${esc(i.rom)}" list="rooms"></label>
<label>Kjøpsår<input name="aar" type="number" min="1900" max="2100" inputmode="numeric" value="${i.aar ?? ""}"></label>
<label>Garanti til<input name="garanti_til" type="date" value="${esc(i.garanti_til || "")}"></label>
<label class="w2">Beskrivelse<textarea name="beskrivelse">${esc(i.beskrivelse)}</textarea></label>
${session ? `<label class="w2 chk"><input type="checkbox" name="utlan" ${i.utlan ? "checked" : ""}> Kan lånes av husstanden</label>` : ""}
${(() => { const l = loans.find((x) => x.item_id === i.id && x.status === "godkjent"); return l ? `<p class="w2 meta"><b>Utlånt til ${who(l.laaner_email)}</b> siden ${dato(l.besvart)}${l.til_dato ? `, skal leveres ${dato(l.til_dato)}` : ""}.</p>` : ""; })()}
${i.garanti_til ? `<div class="w2">${warranty(i)}</div>` : ""}
<div class="w2 rc"><span class="meta" id="rcSt">${hasRec(i) ? "Kvittering er lagret." : "Ingen kvittering."}</span>
<button type="button" id="rcAdd">${hasRec(i) ? "Bytt kvittering" : "Legg til kvittering"}</button>${hasRec(i) ? `<button type="button" data-rcpt="${esc(i.id)}">Vis</button><button type="button" id="rcDel">Fjern</button>` : ""}
<input type="file" id="rcFile" accept="image/*" hidden></div>
<div class="w2 row"><button class="p" type="submit">Lagre endringer</button><button type="button" id="edCancel">Avbryt</button><button type="button" class="del" data-del="${esc(i.id)}">Slett</button></div>
</form></li>`;
}
let pendingRec; // undefined = uendret, null = fjernet, streng = nytt bilde

function render() {
  const q = $("q").value.toLowerCase(), fc = $("fc").value;
  const tot = items.reduce((s, i) => s + (i.verdi || 0), 0);
  $("tot").textContent = kr(tot); $("cnt").textContent = items.length;
  const by = {};
  items.forEach((i) => { const r = i.rom || "Uten rom"; by[r] = (by[r] || 0) + (i.verdi || 0); });
  const rooms = Object.entries(by).sort((a, b) => b[1] - a[1]);
  if (roomF && !by[roomF]) roomF = "";
  $("cats").innerHTML = rooms.length > 1 ? [["", tot], ...rooms].map(([r, v]) => `<button type="button" data-rf="${esc(r)}" aria-pressed="${r === roomF}">${esc(r || "Alle")}<small>${kr(v)}</small></button>`).join("") : "";
  const vis = items.filter((i) => i.id === editing || ((!roomF || (i.rom || "Uten rom") === roomF) && (!fc || i.kategori === fc) && (!q || [i.navn, i.merke, i.rom, i.beskrivelse, i.kategori].join(" ").toLowerCase().includes(q))));
  $("list").innerHTML = vis.length ? vis.map((i) => i.id === editing ? editRow(i) : itemRow(i)).join("")
    : `<li class="empty">${items.length ? "Ingen treff." : "Ingen eiendeler ennå. Trykk på kameraknappen nederst for å starte."}</li>`;
}
let roomF = "";
$("cats").onclick = (e) => { const b = e.target.closest("[data-rf]"); if (b) { roomF = b.dataset.rf; render(); } };
$("list").addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("li.card")) { e.preventDefault(); e.target.click(); } });

async function showReceipt(id) {
  const it = items.find((i) => i.id === id);
  let src = typeof pendingRec === "string" && editing === id ? pendingRec : it?.kvittering;
  try { src ||= await store.receipt(id); } catch {}
  if (!src?.startsWith("data:image/")) return st("Fant ikke kvitteringen.", true);
  $("rcImg").src = src; $("rcDlg").showModal();
}
$("rcClose").onclick = () => $("rcDlg").close();

$("list").onclick = async (e) => {
  const rc = e.target.closest("[data-rcpt]");
  if (rc) { e.preventDefault(); return showReceipt(rc.dataset.rcpt); }
  const ed = e.target.closest("[data-edit]");
  if (ed) { editing = ed.dataset.edit; pendingRec = undefined; render(); $("edf")?.scrollIntoView?.({ block: "start", behavior: "smooth" }); return; }
  if (e.target.id === "edCancel") { editing = null; render(); return; }
  if (e.target.id === "rcAdd") return $("rcFile").click();
  if (e.target.id === "rcDel") { pendingRec = null; $("rcSt").textContent = "Kvitteringen fjernes når du lagrer."; return; }
  if (e.target.id === "edPrice") {
    const f = $("edf").elements, b = e.target;
    b.disabled = true; b.textContent = "Henter …";
    try {
      const res = await fetch("api/estimate", { method: "POST", headers: authHeaders(), body: JSON.stringify({ navn: f.navn.value, merke: f.merke.value || null, tilstand: f.tilstand.value }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Fikk ikke hentet pris.");
      f.verdi.value = data.verdi_nok;
    } catch (err) { st(err.message, true); }
    b.disabled = false; b.textContent = "Ny pris";
    return;
  }
  const lb = e.target.closest("[data-lend]");
  if (lb) {
    const it = items.find((i) => i.id === lb.dataset.lend);
    lb.disabled = true;
    try { await store.setLend(it.id, !it.utlan); it.utlan = !it.utlan; render(); }
    catch { lb.disabled = false; st("Fikk ikke endret utlån. Prøv igjen.", true); }
    return;
  }
  const b = e.target.closest("[data-del]");
  if (!b) return;
  if (!b.dataset.c) { b.dataset.c = 1; b.textContent = "Bekreft sletting"; return; }
  await store.del(b.dataset.del);
  items = items.filter((i) => i.id !== b.dataset.del); editing = null; render();
};

$("list").addEventListener("change", async (e) => {
  if (e.target.id !== "rcFile" || !e.target.files[0]) return;
  try {
    const c = await loadImage(e.target.files[0]);
    pendingRec = c.toDataURL("image/jpeg", 0.7);
    $("rcSt").textContent = "Ny kvittering lagres når du trykker «Lagre endringer».";
  } catch { st("Kunne ikke lese bildet.", true); }
});

$("list").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target, f = form.elements, it = items.find((i) => i.id === editing);
  if (!it) return;
  const num = (v) => v === "" ? null : Math.round(+v);
  const upd = {
    ...it,
    navn: f.navn.value.trim() || "Uten navn", kategori: f.kategori.value, verdi: num(f.verdi.value) || 0,
    merke: f.merke.value.trim(), tilstand: f.tilstand.value, rom: f.rom.value.trim(), aar: num(f.aar.value),
    garanti_til: f.garanti_til.value || null, beskrivelse: f.beskrivelse.value.trim(),
    ...(f.utlan && { utlan: f.utlan.checked }),
  };
  if (pendingRec !== undefined) { upd.kvittering = pendingRec; upd.har_kvittering = !!pendingRec; }
  const btn = form.querySelector("[type=submit]"); btn.disabled = true;
  try {
    await store.put(upd);
    if (store !== localStore) delete upd.kvittering; // hentes ved behov
    Object.assign(it, upd); if (store !== localStore) delete it.kvittering;
    if (upd.rom) rememberRoom(upd.rom);
    editing = null; pendingRec = undefined; render(); st("Endringene er lagret.");
  } catch { btn.disabled = false; st("Fikk ikke lagret. Prøv igjen.", true); }
});

// Forsikringsrapport: en utskriftsvennlig side som lagres som PDF fra utskriftsdialogen.
$("report").onclick = () => {
  const groups = {};
  for (const i of items) (groups[i.rom || "Uten rom"] ||= []).push(i);
  const tot = items.reduce((s, i) => s + (i.verdi || 0), 0);
  const rooms = Object.keys(groups).sort((a, b) => a === "Uten rom" ? 1 : b === "Uten rom" ? -1 : a.localeCompare(b, "nb"));
  $("rep").innerHTML = `<h1>Eiendelsoversikt</h1>
<p>${esc(session?.user.email || "")} · laget ${new Date().toLocaleDateString("nb-NO", { day: "numeric", month: "long", year: "numeric" })} · ${items.length} eiendeler · samlet anslått verdi <b>${kr(tot)}</b></p>
<p class="small">Verdiene er anslått bruktverdi i dag, ikke nypris.</p>
${rooms.map((r) => `<h2>${esc(r)} <span>${kr(groups[r].reduce((s, i) => s + (i.verdi || 0), 0))}</span></h2>
<table><thead><tr><th></th><th>Eiendel</th><th>Kategori</th><th>Merke/modell</th><th>Tilstand</th><th>Kjøpsår</th><th>Garanti</th><th>Kvittering</th><th class="r">Verdi</th></tr></thead><tbody>
${groups[r].map((i) => `<tr><td>${i.bilde?.startsWith("data:image/") ? `<img alt="" src="${esc(i.bilde)}">` : ""}</td><td><b>${esc(i.navn)}</b>${i.beskrivelse ? `<br><span class="small">${esc(i.beskrivelse)}</span>` : ""}</td><td>${esc(i.kategori)}</td><td>${esc(i.merke)}</td><td>${esc(i.tilstand)}</td><td>${esc(i.aar || "")}</td><td>${esc(i.garanti_til || "")}</td><td>${hasRec(i) ? "Ja" : ""}</td><td class="r">${kr(i.verdi)}</td></tr>`).join("")}
</tbody></table>`).join("")}`;
  document.body.classList.add("printing");
  const done = () => { document.body.classList.remove("printing"); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
};

$("q").oninput = render; $("fc").onchange = render;

$("csv").onclick = () => {
  const h = ["Navn","Kategori","Merke/modell","Tilstand","Rom","Kjøpsår","Verdi (kr)","Beskrivelse","Lagret","Til utlån","Garanti til","Kvittering"];
  const rows = items.map((i) => [i.navn, i.kategori, i.merke, i.tilstand, i.rom, i.aar || "", i.verdi, i.beskrivelse, (i.lagret || "").slice(0, 10), i.utlan ? "Ja" : "", i.garanti_til || "", hasRec(i) ? "Ja" : ""]);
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
      : "Lagres bare på denne enheten. Logg inn under «Meg» for å lagre på brukeren din.";
  } catch {
    items = [];
    $("where").textContent = "Fikk ikke hentet listen. Sjekk nettet og prøv igjen.";
  }
  render();
  fillRooms();
  updateAccount();
  loadLan();
}

// --- Utlån-fanen ---
let loans = [], avail = [];
const who = (e) => esc((e || "ukjent").split("@")[0]);
const dato = (t) => t ? new Date(t).toLocaleDateString("nb-NO", { day: "numeric", month: "short" }) : "";
const thumb = (b) => b?.startsWith("data:image/") ? `<img alt="" src="${esc(b)}">` : `<div class="ph"></div>`;
const row = (img, nm, meta, btns = "") => `<li class="it">${img}<div><div class="nm">${esc(nm)}</div><div class="meta">${meta}</div></div><div class="val">${btns}</div></li>`;

// --- Visninger og menyen nederst ---
const VIEWS = { mine: "vMine", add: "vAdd", lan: "tabLan", meg: "vMeg" };
let view = "mine";
function showView(v) {
  if (v === "lan" && !session) v = "meg";
  view = v;
  for (const [k, id] of Object.entries(VIEWS)) $(id).hidden = k !== v;
  document.querySelectorAll(".nav [data-v]").forEach((b) => {
    const k = b.dataset.v === "addv" ? "add" : b.dataset.v;
    if (b.classList.contains("fab")) return;
    if (k === v) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  if (v === "lan") loadLan();
  window.scrollTo?.(0, 0);
}
const showTab = (t) => showView(t === "lan" ? "lan" : "mine");
document.querySelector(".nav").onclick = (e) => {
  const b = e.target.closest("[data-v]"); if (!b) return;
  if (b.dataset.v === "add") { showView("add"); $("camfile").click(); }
  else showView(b.dataset.v === "addv" ? "add" : b.dataset.v);
};

async function loadLan() {
  $("nLan").hidden = !session;
  if (!$("lendPick").hidden) renderLendPick();
  if (!session || !store.loans) { loans = []; avail = []; if (view === "lan") showView("mine"); return; }
  try {
    [loans, avail] = await Promise.all([store.loans(), store.lendable()]);
    $("lanSt").textContent = "";
  } catch { $("lanSt").textContent = "Fikk ikke hentet utlån. Prøv igjen."; }
  renderLan(); render(); updatePushBox();
}

function renderLan() {
  const me = session?.user.id;
  const bilde = (id) => (items.find((i) => i.id === id) || avail.find((i) => i.id === id))?.bilde;
  const req = loans.filter((l) => l.eier_id === me && l.status === "ventende");
  const out = loans.filter((l) => l.eier_id === me && l.status === "godkjent");
  const inn = loans.filter((l) => l.laaner_id === me && l.status === "godkjent");
  const mine = (id) => loans.find((l) => l.item_id === id && l.laaner_id === me && ["ventende", "godkjent", "avslatt"].includes(l.status));
  $("lanBadge").hidden = !req.length; $("lanBadge").textContent = req.length;
  $("lanReq").hidden = !req.length;
  const due = (l) => l.til_dato ? (l.til_dato < today() ? ` · <b class="late">skulle vært levert ${dato(l.til_dato)}</b>` : ` · til ${dato(l.til_dato)}`) : "";
  $("l_req").innerHTML = req.map((l) => row(thumb(bilde(l.item_id)), l.navn, `${who(l.laaner_email)} vil låne · spurt ${dato(l.opprettet)}${l.til_dato ? ` · trenger den til ${dato(l.til_dato)}` : ""}`,
    `<button class="p" data-ans="godkjent" data-id="${esc(l.id)}">Godkjenn</button><button data-ans="avslatt" data-id="${esc(l.id)}">Avslå</button>`)).join("");
  $("lanOut").hidden = !out.length;
  $("l_out").innerHTML = out.map((l) => row(thumb(bilde(l.item_id)), l.navn, `Lånt ut til <b>${who(l.laaner_email)}</b> siden ${dato(l.besvart)}${due(l)}`,
    `<button data-ans="levert" data-id="${esc(l.id)}">Levert tilbake</button>`)).join("");
  $("lanIn").hidden = !inn.length;
  $("l_borrow").innerHTML = inn.map((l) => row(thumb(bilde(l.item_id)), l.navn, `Lånt av ${who(l.eier_email)} siden ${dato(l.besvart)}${due(l)}`)).join("");
  $("l_avail").innerHTML = avail.length ? avail.map((i) => {
    const l = mine(i.id);
    const meta = esc([i.kategori, i.tilstand].filter(Boolean).join(" · ")) + ` · eies av ${who(i.eier)}`;
    const ask = (label) => `<label class="due">Trenger til (valgfritt)<input type="date" min="${today()}" data-due="${esc(i.id)}"></label><button class="p" data-req="${esc(i.id)}">${label}</button>`;
    const btn = !l ? ask("Be om å få låne")
      : l.status === "ventende" ? `<span class="meta">Venter på svar</span><button data-cancel="${esc(l.id)}">Trekk</button>`
      : l.status === "godkjent" ? `<span class="meta">Du låner denne</span>`
      : `<span class="meta">Avslått</span>${ask("Spør igjen")}`;
    return row(thumb(i.bilde), i.navn, meta, btn);
  }).join("") : `<li class="empty">Ingen andre har merket noe til utlån ennå.</li>`;
}

// --- Velg flere ting til utlån, med søk ---
function renderLendPick() {
  const q = $("lendQ").value.trim().toLowerCase();
  const me = session?.user.id;
  const ute = new Set(loans.filter((l) => l.eier_id === me && l.status === "godkjent").map((l) => l.item_id));
  const hit = items.filter((i) => !q || [i.navn, i.kategori, i.merke, i.rom].some((v) => (v || "").toLowerCase().includes(q)));
  const n = items.filter((i) => i.utlan).length;
  $("lendCount").textContent = `${n} av ${items.length} ting er til utlån.` + (q ? ` Viser ${hit.length} treff.` : "");
  $("lendList").innerHTML = hit.length ? hit.map((i) => {
    const meta = esc([i.kategori, i.rom].filter(Boolean).join(" · "));
    return `<li class="it pick" data-row="${esc(i.id)}">${thumb(i.bilde)}<div><div class="nm">${esc(i.navn || "Uten navn")}</div><div class="meta">${meta}${ute.has(i.id) ? " · utlånt nå" : ""}</div></div><div class="val"><input type="checkbox" aria-label="Til utlån: ${esc(i.navn || "")}" data-lend="${esc(i.id)}" ${i.utlan ? "checked" : ""} ${ute.has(i.id) ? "disabled" : ""}></div></li>`;
  }).join("") : `<li class="empty">${items.length ? "Ingen treff." : "Du har ingen eiendeler ennå."}</li>`;
}
$("lendOpen").onclick = () => { $("lendPick").hidden = false; $("lendOpen").hidden = true; $("lendQ").value = ""; renderLendPick(); $("lendQ").focus(); };
$("lendDone").onclick = () => { $("lendPick").hidden = true; $("lendOpen").hidden = false; };
$("lendQ").oninput = renderLendPick;
// Trykk hvor som helst på raden for å krysse av.
$("lendList").onclick = (e) => {
  if (e.target.matches("input")) return;
  const c = e.target.closest("li.pick")?.querySelector("[data-lend]");
  if (c && !c.disabled) { c.checked = !c.checked; c.dispatchEvent(new Event("change", { bubbles: true })); }
};
$("lendList").onchange = async (e) => {
  const c = e.target.closest("[data-lend]"); if (!c) return;
  const it = items.find((i) => i.id === c.dataset.lend); if (!it) return;
  c.disabled = true;
  try { await store.setLend(it.id, c.checked); it.utlan = c.checked; render(); }
  catch { c.checked = !c.checked; $("lendCount").textContent = "Fikk ikke lagret. Prøv igjen."; }
  c.disabled = false; renderLendPick();
};

// --- Push-varsler ---
let vapidKey = null;
function notifyLoan(id) {
  if (!id || !session) return;
  fetch("api/notify", { method: "POST", headers: authHeaders(), body: JSON.stringify({ laan_id: id }) }).catch(() => {});
}
const pushOk = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
async function updatePushBox() {
  const box = $("pushBox");
  box.hidden = !session || !vapidKey;
  if (box.hidden) return;
  const ios = /iphone|ipad/i.test(navigator.userAgent) && !navigator.standalone;
  if (!pushOk()) { $("pushTxt").textContent = ios ? "På iPhone må appen legges til på Hjem-skjermen (Del → Legg til på Hjem-skjerm) for å få varsler." : "Denne nettleseren støtter ikke varsler."; $("pushOn").hidden = true; return; }
  const reg = await navigator.serviceWorker.ready.catch(() => null);
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  const on = sub && Notification.permission === "granted";
  $("pushTxt").textContent = on ? "Varsler er på for denne enheten." : Notification.permission === "denied" ? "Varsler er blokkert i nettleserinnstillingene." : "Få beskjed når noen vil låne noe av deg, eller svarer på forespørselen din.";
  $("pushOn").hidden = on || Notification.permission === "denied";
}
$("pushOn").onclick = async () => {
  try {
    if (await Notification.requestPermission() !== "granted") return updatePushBox();
    const reg = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(vapidKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await store.savePush(sub);
  } catch { $("pushTxt").textContent = "Fikk ikke slått på varsler. Prøv igjen."; return; }
  updatePushBox();
};

$("tabLan").onclick = async (e) => {
  const b = e.target.closest("button[data-ans],button[data-req],button[data-cancel]");
  if (!b) return;
  b.disabled = true;
  try {
    if (b.dataset.ans) {
      await store.answerLoan(b.dataset.id, b.dataset.ans);
      if (b.dataset.ans !== "levert") notifyLoan(b.dataset.id);
    } else if (b.dataset.cancel) await store.cancelLoan(b.dataset.cancel);
    else {
      // «Spør igjen» etter avslag: det gamle avslaget blir liggende, det sendes bare en ny forespørsel.
      const til = [...$("tabLan").querySelectorAll("[data-due]")].find((x) => x.dataset.due === b.dataset.req)?.value;
      notifyLoan(await store.requestLoan(avail.find((i) => i.id === b.dataset.req), til));
    }
  } catch (err) {
    $("lanSt").textContent = /duplicate|unique/i.test(err?.message || "") ? "Den er allerede forespurt eller utlånt." : "Det gikk ikke. Prøv igjen.";
  }
  await loadLan();
};

async function updateAccount() {
  if (!sb) return;
  $("acct").hidden = false;
  $("login").hidden = !!session;
  $("acctBtns").hidden = !session;
  $("acctTxt").textContent = session
    ? `Innlogget som ${session.user.email}.`
    : "Logg inn for å lagre listen på brukeren din, så finner du den igjen på alle enheter og kan låne med husstanden.";
  $("who").textContent = session ? session.user.email.split("@")[0] : "";
  loadHousehold(); loadCredits();
  $("delBox").hidden = !session;
  $("migrate").hidden = true;
  if (session) {
    const local = await localStore.all().catch(() => []);
    if (local.length) {
      $("migrate").hidden = false;
      $("migrate").textContent = `Flytt ${local.length} lokale eiendeler hit`;
    }
  }
}

// --- Bildekreditt og påfylling med Vipps ---
function showCredits(n) {
  $("krN").textContent = new Intl.NumberFormat("nb-NO").format(n);
  $("krHint").hidden = false;
  $("krHint").textContent = n > 0 ? `Du har ${new Intl.NumberFormat("nb-NO").format(n)} bilder igjen.` : "Du er tom for bilder. Fyll på under «Meg».";
}
async function loadCredits() {
  $("krBox").hidden = true; $("krHint").hidden = true;
  if (!session) return;
  try {
    const r = await fetch("api/kreditt", { headers: authHeaders() });
    const d = await r.json();
    if (!r.ok || !d.aktiv) return;
    $("krBox").hidden = false; showCredits(d.bilder);
    $("krPk").innerHTML = d.vipps ? d.pakker.map((p) => `<button data-kr="${p.kr}">Betal ${p.kr} kr med Vipps<small>${new Intl.NumberFormat("nb-NO").format(p.bilder)} bilder</small></button>`).join("") : "";
    $("krSt").textContent = d.vipps ? "" : "Påfylling er ikke slått på ennå.";
    await loadPurchases();
  } catch {}
}
// Kjøpshistorikk (bare betalte kjøp; radtilgang sørger for at man bare ser sine egne).
async function loadPurchases() {
  $("krHist").hidden = true;
  if (!sb || !session) return;
  const { data, error } = await sb.from("kjop").select("reference,belop_ore,bilder,betalt").eq("status", "betalt").order("betalt", { ascending: false });
  if (error || !data?.length) return;
  const nf = new Intl.NumberFormat("nb-NO"), df = new Intl.DateTimeFormat("nb-NO", { dateStyle: "medium", timeStyle: "short" });
  $("krList").innerHTML = data.map((k) => `<li><span>${esc(df.format(new Date(k.betalt)))} · ${nf.format(k.belop_ore / 100)} kr · ${nf.format(k.bilder)} bilder</span><small>${esc(k.reference.slice(-8))}</small></li>`).join("");
  $("krHist").hidden = false;
}

// --- Slett kontoen ---
$("delAcct").onclick = async () => {
  const b = $("delAcct");
  if (!b.dataset.c) { b.dataset.c = 1; b.textContent = "Ja, slett alt for godt"; $("delSt").textContent = "Trykk en gang til for å bekrefte. Dette kan ikke angres."; return; }
  b.disabled = true; $("delSt").textContent = "Sletter …";
  try {
    const r = await fetch("api/konto", { method: "DELETE", headers: authHeaders() });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error);
    await sb.auth.signOut().catch(() => {});
    $("delSt").textContent = "Kontoen er slettet.";
    st("Kontoen og alle dataene dine er slettet.");
  } catch (err) { b.disabled = false; delete b.dataset.c; b.textContent = "Slett kontoen min"; $("delSt").textContent = err.message || "Fikk ikke slettet kontoen."; }
};
$("krPk").onclick = async (e) => {
  const b = e.target.closest("[data-kr]"); if (!b) return;
  b.disabled = true; $("krSt").textContent = "Åpner Vipps …";
  try {
    const r = await fetch("api/vipps/start", { method: "POST", headers: authHeaders(), body: JSON.stringify({ kr: +b.dataset.kr }) });
    const d = await r.json();
    if (!r.ok || !d.url) throw new Error(d.error);
    location.href = d.url;
  } catch (err) { b.disabled = false; $("krSt").textContent = err.message || "Fikk ikke åpnet Vipps."; }
};
// Tilbake fra Vipps: sjekk betalingen noen ganger til den er avklart.
async function checkPayment(ref) {
  history.replaceState(null, "", location.pathname);
  showView("meg"); st("Sjekker betalingen …");
  for (let i = 0; i < 8; i++) {
    try {
      const d = await fetch(`api/vipps/status/${encodeURIComponent(ref)}`, { headers: authHeaders() }).then((r) => r.json());
      if (d.status === "betalt") { showCredits(d.saldo); return st(`Takk! ${new Intl.NumberFormat("nb-NO").format(d.bilder)} bilder er lagt til.`); }
      if (d.status === "avbrutt") return st("Betalingen ble avbrutt. Ingenting er trukket.", true);
    } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  st("Betalingen er ikke bekreftet ennå. Åpne «Meg» igjen om litt.", true);
}

// --- Husstanden: se og inviter medlemmer ---
async function loadHousehold() {
  if (!session || !sb) { $("hhBox").hidden = true; return; }
  const { data, error } = await sb.from("husstand").select("email").order("email");
  if (error || !data?.length) { $("hhBox").hidden = true; return; }
  const me = session.user.email.toLowerCase();
  $("hhBox").hidden = false;
  $("hhList").innerHTML = data.map((m) => `<li><span>${esc(m.email)}${m.email === me ? " (deg)" : ""}</span>${m.email === me ? "" : `<button data-rm="${esc(m.email)}">Fjern</button>`}</li>`).join("");
}
$("hhForm").onsubmit = async (e) => {
  e.preventDefault();
  const email = $("hhEmail").value.trim().toLowerCase();
  const { error } = await sb.from("husstand").insert({ email });
  $("hhSt").textContent = error
    ? (/duplicate|unique/i.test(error.message) ? "Den e-posten er allerede med." : "Fikk ikke invitert. Sjekk e-posten og prøv igjen.")
    : `${email} er lagt til. Be dem åpne appen og opprette konto med den e-posten.`;
  if (!error) $("hhEmail").value = "";
  loadHousehold();
};
$("hhList").onclick = async (e) => {
  const b = e.target.closest("[data-rm]"); if (!b) return;
  if (!b.dataset.c) { b.dataset.c = 1; b.textContent = "Bekreft"; return; }
  await sb.from("husstand").delete().eq("email", b.dataset.rm);
  loadHousehold();
};

// --- Introduksjon første gang ---
const INTRO_KEY = "eiendeler-intro";
let slide = 0;
function showSlide(n) {
  slide = n;
  document.querySelectorAll("#intro .slide").forEach((el) => el.hidden = +el.dataset.s !== n);
  document.querySelectorAll("#intro .dots i").forEach((d, i) => d.classList.toggle("on", i === n));
  $("introNext").textContent = n === 2 ? "Kom i gang" : "Neste";
}
function openIntro() { showSlide(0); $("intro").hidden = false; $("introNext").focus(); }
function closeIntro() { $("intro").hidden = true; try { localStorage.setItem(INTRO_KEY, "1"); } catch {} }
$("introNext").onclick = () => slide < 2 ? showSlide(slide + 1) : closeIntro();
$("introSkip").onclick = closeIntro;
$("introAgain").onclick = openIntro;
try { if (!localStorage.getItem(INTRO_KEY)) openIntro(); } catch {}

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
    vapidKey = cfg.vapidPublicKey || null;
    if (cfg.supabaseUrl && window.supabase) {
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
      session = (await sb.auth.getSession()).data.session;
      store = session ? cloudStore(sb, session.user.id) : localStore;
      sb.auth.onAuthStateChange((_ev, s) => {
        const changed = (s?.user?.id) !== (session?.user?.id);
        session = s; store = s ? cloudStore(sb, s.user.id) : localStore;
        if (changed) load();
      });
    }
  } catch { /* uten nett eller uten Supabase: bruk lokal lagring */ }
  await load();
  const qs = new URLSearchParams(location.search);
  if (qs.get("tab") === "lan") showTab("lan");
  if (qs.get("betaling") && session) checkPayment(qs.get("betaling"));
}
start();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
