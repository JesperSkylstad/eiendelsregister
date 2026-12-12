import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { fileURLToPath } from "node:url";
import { createHash, timingSafeEqual } from "node:crypto";
import { identify, estimate, InputError } from "./identify.js";
import { vapidKeys, createNotifier } from "./push.js";

const digest = (s) => createHash("sha256").update(String(s)).digest();

// Sjekker en Supabase-innlogging mot Supabase sitt auth-API, og at brukeren står i ALLOWED_EMAILS eller i husstanden.
export function supabaseVerifier({ url, key, allowedEmails = [] }, fetchFn = fetch) {
  if (!url || !key) return null;
  const allowed = allowedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean);
  return async (token) => {
    const r = await fetchFn(`${url.replace(/\/$/, "")}/auth/v1/user`, { headers: { apikey: key, authorization: `Bearer ${token}` } });
    if (!r.ok) return false;
    const user = await r.json();
    if (allowed.length === 0 || allowed.includes(String(user.email || "").toLowerCase())) return true;
    // Medlemmer som er invitert i appen (tabellen husstand) slipper også inn.
    const h = await fetchFn(`${url.replace(/\/$/, "")}/rest/v1/rpc/i_husstand`, { method: "POST", headers: { apikey: key, authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" });
    return h.ok && (await h.json()) === true;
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
      try { if (await verifyToken(auth.slice(7))) return next(); } catch (e) { console.error("Supabase-sjekk feilet", e.message); }
    }
    if (want) {
      let got = req.get("x-app-password");
      try { got = got && decodeURIComponent(got); } catch { got = ""; }
      if (got && timingSafeEqual(digest(got), want)) return next();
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
} = {}) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "8mb" }));
  app.use(express.static(fileURLToPath(new URL("./public", import.meta.url))));
  app.get("/vendor/supabase.js", (_req, res) => res.sendFile(fileURLToPath(new URL("./node_modules/@supabase/supabase-js/dist/umd/supabase.js", import.meta.url))));

  // Offentlige verdier appen trenger for å snakke med Supabase (nøkkelen er den publiserbare).
  app.get("/api/config", (_req, res) => res.json(
    supabase.url && supabase.key ? { supabaseUrl: supabase.url, supabaseKey: supabase.key, ...(notify && vapid && { vapidPublicKey: vapid.publicKey }) } : {},
  ));

  app.get("/api/health", (_req, res) => res.json({ ok: true, passwordRequired: Boolean(password), loginEnabled: Boolean(verifyToken) }));

  const access = requireAccess({ password, verifyToken });
  app.post("/api/identify", access, rateLimit(maxPerHour), async (req, res) => {
    const t0 = Date.now();
    try { const r = await identifyFn(req.body ?? {}); console.log(`Gjenkjenning: ${r.gjenstander?.length ?? 0} ting på ${Date.now() - t0} ms`); res.json(r); } catch (err) { sendError(res, err); }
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
