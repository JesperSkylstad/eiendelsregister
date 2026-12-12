import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { fileURLToPath } from "node:url";
import { identify, InputError } from "./identify.js";

export function createApp({ identifyFn = identify } = {}) {
  const app = express();
  app.use(express.json({ limit: "8mb" }));
  app.use(express.static(fileURLToPath(new URL("./public", import.meta.url))));

  app.get("/api/health", (_req, res) => res.json({ ok: true }));

  app.post("/api/identify", async (req, res) => {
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
  createApp().listen(port, () => console.log(`Eiendelsregister kjører på http://localhost:${port}`));
}
