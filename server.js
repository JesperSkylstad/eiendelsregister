import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { fileURLToPath } from "node:url";
import { createHash, timingSafeEqual } from "node:crypto";
import { identify, estimate, InputError } from "./identify.js";
import { vapidKeys, createNotifier } from "./push.js";
import { createJobs } from "./bakgrunn.js";
import { selger as selgerFraEnv, omSide, salgsbetingelser, personvern } from "./sider.js";
import { packages, vippsConfig, vippsClient, newReference, REF } from "./vipps.js";

const digest = (s) => createHash("sha256").update(String(s)).digest();

// Sjekker en Supabase-innlogging mot Supabase sitt auth-API, og at brukeren står i ALLOWED_EMAILS eller i husstanden.
export function supabaseVerifier({ url, key, allowedEmails = [] }, fetchFn = fetch) {
  if (!url || !key) return null;
  const allowed = allowedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean);
  return async (token) => {
    const r = await fetchFn(`${url.replace(/\/$/, "")}/auth/v1/user`, { headers: { apikey: key, authorization: `Bearer ${token}` } });
    if (!r.ok) return false;
    const user = await r.json();
    const email = String(user.email || "").toLowerCase();
    // De i ALLOWED_EMAILS er eierne av appen og bruker den gratis (de betaler selv for Claude).
    if (allowed.includes(email)) return { id: user.id, email, free: true };
    if (allowed.length === 0) return { id: user.id, email, free: false };
    // Medlemmer som er invitert i appen (tabellen husstand) slipper også inn.
    const h = await fetchFn(`${url.replace(/\/$/, "")}/rest/v1/rpc/i_husstand`, { method: "POST", headers: { apikey: key, authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" });
    return h.ok && (await h.json()) === true ? { id: user.id, email, free: false } : false;
  };
}

// Gjenkjenning krever enten gyldig innlogging (Supabase) eller riktig APP_PASSWORD,
// så ingen andre kan bruke opp API-kredittene dine. Er ingen av dem satt opp, er den åpen.
export function requireAccess({ password, verifyToken }) {
  if (!password && !verifyToken) return (_req, _res, next) => next();
  const want = password && digest(password);
  return async (req, res, next) => {
    const auth = req.get("authorization") || "";
    if (verifyToken && auth.startsWith("Bearer ")) {
      try {
        const u = await verifyToken(auth.slice(7));
        if (u) { req.user = u === true ? { free: true } : u; req.token = auth.slice(7); return next(); }
      } catch (e) { console.error("Supabase-sjekk feilet", e.message); }
    }
    if (want) {
      let got = req.get("x-app-password");
      try { got = got && decodeURIComponent(got); } catch { got = ""; }
      if (got && timingSafeEqual(digest(got), want)) { req.user = { free: true }; return next(); }
    }
    res.status(401).json({ error: verifyToken ? "Du må logge inn først." : "Feil eller manglende passord." });
  };
}

// Enkel grense per IP: maks antall gjenkjenninger per time.
export function rateLimit(max, windowMs = 60 * 60 * 1000) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const list = (hits.get(req.ip) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: "Grensen for antall bilder per time er nådd." });
    list.push(now); hits.set(req.ip, list); next();
  };
}

function sendError(res, err) {
  if (err instanceof InputError) return res.status(400).json({ error: err.message });
  if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "For mange forespørsler. Prøv igjen om litt." });
  if (err instanceof Anthropic.AuthenticationError) {
    console.error("Mangler eller ugyldig Anthropic-innlogging/API-nøkkel");
    return res.status(500).json({ error: "Serveren mangler tilgang til Claude." });
  }
  if (err.status === 422) return res.status(422).json({ error: "Kunne ikke analyseres." });
  console.error(err);
  res.status(502).json({ error: "Det feilet. Prøv igjen." });
}

export function createApp({
  identifyFn = identify,
  estimateFn = estimate,
  password = process.env.APP_PASSWORD,
  maxPerHour = Number(process.env.MAX_PER_HOUR) || 60,
  supabase = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_KEY, allowedEmails: (process.env.ALLOWED_EMAILS || "").split(",") },
  verifyToken = supabaseVerifier(supabase),
  vapid = vapidKeys(),
  notify = createNotifier({ ...supabase, vapid, subject: process.env.VAPID_SUBJECT }),
  kreditt = process.env.KREDITT === "on",
  startpakke = Number(process.env.STARTPAKKE ?? 1000),
  pakker = packages(),
  serviceKey = process.env.SUPABASE_SERVICE_KEY,
  vipps = vippsConfig() && vippsClient(vippsConfig()),
  fetchFn = fetch,
  selger = selgerFraEnv(),
  bakgrunn = true,
} = {}) {
  const sbBase = (supabase.url || "").replace(/\/$/, "");
  // Kall mot Supabase som brukeren selv (radtilgang gjelder) eller som server (service-nøkkel).
  const sbUser = async (token, path, body) => {
    const r = await fetchFn(`${sbBase}${path}`, { method: body ? "POST" : "GET", headers: { apikey: supabase.key, authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
    if (!r.ok) throw new Error(`Supabase ${path} ${r.status}`);
    return r.json();
  };
  const sbServer = async (path, { method = "GET", body, prefer } = {}) => {
    const r = await fetchFn(`${sbBase}${path}`, { method, headers: { apikey: serviceKey, "content-type": "application/json", ...(prefer && { prefer }) }, ...(body && { body: JSON.stringify(body) }) });
    if (!r.ok) throw new Error(`Supabase ${path} ${r.status}`);
    return r.status === 204 ? null : r.json().catch(() => null);
  };
  // Med kreditt på betaler alle innloggede likt: saldo, trekk per bilde og påfylling.
  const jobs = bakgrunn && sbBase && serviceKey ? createJobs({ sbServer, vipps: kreditt ? vipps : null, vapid: notify ? vapid : null, subject: process.env.VAPID_SUBJECT || undefined }) : null;
  const paying = (req) => kreditt && sbBase && req.token && req.user?.id;
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "8mb" }));
  app.use(express.static(fileURLToPath(new URL("./public", import.meta.url))));
  app.get("/om", (_req, res) => res.type("html").send(omSide(selger, pakker, startpakke)));
  app.get("/salgsbetingelser", (_req, res) => res.type("html").send(salgsbetingelser(selger, pakker)));
  app.get("/personvern", (_req, res) => res.type("html").send(personvern(selger)));
  app.get("/vendor/supabase.js", (_req, res) => res.sendFile(fileURLToPath(new URL("./node_modules/@supabase/supabase-js/dist/umd/supabase.js", import.meta.url))));

  // Offentlige verdier appen trenger for å snakke med Supabase (nøkkelen er den publiserbare).
  app.get("/api/config", (_req, res) => res.json(
    supabase.url && supabase.key ? { supabaseUrl: supabase.url, supabaseKey: supabase.key, ...(notify && vapid && { vapidPublicKey: vapid.publicKey }) } : {},
  ));

  app.get("/api/health", (_req, res) => { jobs?.tick(); res.json({ ok: true, passwordRequired: Boolean(password), loginEnabled: Boolean(verifyToken) }); });

  const access = requireAccess({ password, verifyToken });
  app.post("/api/identify", access, rateLimit(maxPerHour), async (req, res) => {
    const t0 = Date.now();
    try {
      // Med bildekreditt: sjekk saldo før, og trekk ett bilde først når gjenkjenningen har lyktes.
      if (paying(req) && (await sbUser(req.token, "/rest/v1/rpc/min_kreditt", { startpakke })) <= 0) {
        return res.status(402).json({ error: "Du er tom for bilder. Fyll på under «Meg».", tom: true });
      }
      const r = await identifyFn(req.body ?? {});
      if (paying(req)) r.bilderIgjen = Math.max(0, await sbUser(req.token, "/rest/v1/rpc/bruk_bilde", {}));
      console.log(`Gjenkjenning: ${r.gjenstander?.length ?? 0} ting på ${Date.now() - t0} ms`);
      res.json(r);
    } catch (err) { sendError(res, err); }
  });

  // Saldo og pakker.
  app.get("/api/kreditt", access, async (req, res) => {
    try {
      if (!paying(req)) return res.json({ aktiv: false, gratis: true });
      res.json({ aktiv: true, gratis: false, bilder: await sbUser(req.token, "/rest/v1/rpc/min_kreditt", { startpakke }), pakker, vipps: !!(vipps && serviceKey) });
    } catch (err) { console.error(err); res.status(502).json({ error: "Fikk ikke hentet saldo." }); }
  });

  // Start et Vipps-kjøp. Brukeren sendes til Vipps og tilbake til appen.
  app.post("/api/vipps/start", access, rateLimit(20), async (req, res) => {
    if (!paying(req) || !vipps || !serviceKey) return res.status(400).json({ error: "Påfylling er ikke slått på." });
    const pk = pakker.find((p) => p.kr === Number(req.body?.kr));
    if (!pk) return res.status(400).json({ error: "Ukjent pakke." });
    try {
      const reference = newReference();
      await sbServer("/rest/v1/kjop", { method: "POST", body: { reference, user_id: req.user.id, belop_ore: pk.kr * 100, bilder: pk.bilder }, prefer: "return=minimal" });
      const origin = `${req.protocol}://${req.get("host")}`;
      const p = await vipps.create({ reference, ore: pk.kr * 100, returnUrl: `${origin}/?betaling=${reference}`, text: `${pk.bilder} bilder i Eiendelsregister` });
      res.json({ url: p.redirectUrl, reference });
    } catch (err) { console.error(err.message, err.body || ""); res.status(502).json({ error: "Fikk ikke startet Vipps. Prøv igjen." }); }
  });

  // Sjekk et kjøp. Er det godkjent i Vipps, trekkes beløpet og bildene legges til (bare én gang).
  app.get("/api/vipps/status/:ref", access, async (req, res) => {
    const ref = req.params.ref;
    if (!REF.test(ref) || !vipps || !serviceKey || !req.user?.id) return res.status(400).json({ error: "Ugyldig kjøp." });
    try {
      const [k] = await sbServer(`/rest/v1/kjop?reference=eq.${ref}&select=user_id,belop_ore,bilder,status`);
      if (!k || k.user_id !== req.user.id) return res.status(404).json({ error: "Fant ikke kjøpet." });
      if (k.status === "betalt") return res.json({ status: "betalt", bilder: k.bilder, saldo: await sbUser(req.token, "/rest/v1/rpc/min_kreditt", { startpakke }) });
      if (k.status === "avbrutt") return res.json({ status: "avbrutt" });
      const p = await vipps.get(ref);
      if (p.state === "AUTHORIZED") {
        await vipps.capture(ref, k.belop_ore);
        const saldo = await sbServer("/rest/v1/rpc/fullfor_kjop", { method: "POST", body: { ref } });
        return res.json({ status: "betalt", bilder: k.bilder, saldo });
      }
      if (["ABORTED", "EXPIRED", "TERMINATED"].includes(p.state)) {
        await sbServer(`/rest/v1/kjop?reference=eq.${ref}&status=eq.startet`, { method: "PATCH", body: { status: "avbrutt" }, prefer: "return=minimal" });
        return res.json({ status: "avbrutt" });
      }
      res.json({ status: "venter" });
    } catch (err) { console.error(err.message, err.body || ""); res.status(502).json({ error: "Fikk ikke sjekket betalingen." }); }
  });

  // Slett kontoen: fjern fra husstanden og slett brukeren. Alt annet slettes via «on delete cascade»;
  // kjøp beholdes for regnskapet, men uten kobling til brukeren (on delete set null).
  app.delete("/api/konto", access, rateLimit(5), async (req, res) => {
    if (!sbBase || !serviceKey || !req.user?.id) return res.status(400).json({ error: "Kontosletting er ikke slått på." });
    try {
      if (req.user.email) await sbServer(`/rest/v1/husstand?email=eq.${encodeURIComponent(req.user.email.toLowerCase())}`, { method: "DELETE", prefer: "return=minimal" });
      const url = `${sbBase}/auth/v1/admin/users/${encodeURIComponent(req.user.id)}`;
      let r = await fetchFn(url, { method: "DELETE", headers: { apikey: serviceKey } });
      if (r.status === 401 || r.status === 403) r = await fetchFn(url, { method: "DELETE", headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
      if (!r.ok) throw new Error(`Sletting ${r.status}`);
      res.json({ slettet: true });
    } catch (err) { console.error(err.message); res.status(502).json({ error: "Fikk ikke slettet kontoen. Prøv igjen, eller ta kontakt." }); }
  });

  // Ny prisvurdering når navnet endres. Egen grense, siden det er billige tekstkall.
  app.post("/api/estimate", access, rateLimit(maxPerHour * 3), async (req, res) => {
    try { res.json(await estimateFn(req.body ?? {})); } catch (err) { sendError(res, err); }
  });

  // Push-varsel til den andre parten etter en låneforespørsel eller et svar. Krever innlogging.
  app.post("/api/notify", rateLimit(maxPerHour), async (req, res) => {
    const auth = req.get("authorization") || "";
    if (!notify || !verifyToken) return res.json({ sent: 0 });
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    try {
      if (!token || !(await verifyToken(token))) return res.status(401).json({ error: "Du må logge inn først." });
      res.json({ sent: await notify(token, req.body?.laan_id) });
    } catch (err) {
      if (err.status === 400) return res.status(400).json({ error: err.message });
      console.error(err);
      res.status(502).json({ error: "Varselet ble ikke sendt." });
    }
  });

  app.use((err, _req, res, _next) => {
    if (err.type === "entity.too.large") return res.status(413).json({ error: "Bildet er for stort." });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Ugyldig forespørsel." });
    console.error(err);
    res.status(500).json({ error: "Noe gikk galt." });
  });
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  if (!process.env.APP_PASSWORD && !process.env.SUPABASE_URL) console.warn("ADVARSEL: Verken APP_PASSWORD eller Supabase er satt opp. Alle med lenken kan bruke API-kredittene dine.");
  createApp().listen(port, () => console.log(`Eiendelsregister kjører på http://localhost:${port}`));
}
