import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { fileURLToPath } from "node:url";
import { createHash, timingSafeEqual } from "node:crypto";
import { identify, InputError } from "./identify.js";

const digest = (s) => createHash("sha256").update(String(s)).digest();

// Krever riktig passord (APP_PASSWORD) før bilder sendes til Claude,
// så ingen andre kan bruke opp API-kredittene dine.
export function requirePassword(password) {
  if (!password) return (_req, _res, next) => next();
  const want = digest(password);
  return (req, res, next) => {
    let got = req.get("x-app-password");
    try { got = got && decodeURIComponent(got); } catch { got = ""; }
    if (got && timingSafeEqual(digest(got), want)) return next();
    res.status(401).json({ error: "Feil eller manglende passord." });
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

export function createApp({ identifyFn = identify, password = process.env.APP_PASSWORD, maxPerHour = Number(process.env.MAX_PER_HOUR) || 60 } = {}) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "8mb" }));
  app.use(express.static(fileURLToPath(new URL("./public", import.meta.url))));

  app.get("/api/health", (_req, res) => res.json({ ok: true, passwordRequired: Boolean(password) }));

  app.post("/api/identify", requirePassword(password), rateLimit(maxPerHour), async (req, res) => {
    try {
      res.json(await identifyFn(req.body ?? {}));
    } catch (err) {
      if (err instanceof InputError) return res.status(400).json({ error: err.message });
      if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "For mange forespørsler. Prøv igjen om litt." });
      if (err instanceof Anthropic.AuthenticationError) {
        console.error("Mangler eller ugyldig Anthropic-innlogging/API-nøkkel");
        return res.status(500).json({ error: "Serveren mangler tilgang til Claude." });
      }
      if (err.status === 422) return res.status(422).json({ error: "Bildet kunne ikke analyseres." });
      console.error(err);
      res.status(502).json({ error: "Gjenkjenningen feilet. Prøv igjen." });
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
  if (!process.env.APP_PASSWORD) console.warn("ADVARSEL: APP_PASSWORD er ikke satt. Alle med lenken kan bruke API-kredittene dine.");
  createApp().listen(port, () => console.log(`Eiendelsregister kjører på http://localhost:${port}`));
}
