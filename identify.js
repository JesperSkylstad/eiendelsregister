import Anthropic from "@anthropic-ai/sdk";

export const CATEGORIES = [
  "Elektronikk", "Møbler", "Hvitevarer", "Klær og sko", "Smykker og klokker",
  "Kunst og interiør", "Sport og fritid", "Verktøy", "Kjøkkenutstyr",
  "Instrumenter", "Bøker og media", "Kjøretøy", "Annet",
];
export const CONDITIONS = ["Ny", "Som ny", "Pent brukt", "Brukt", "Slitt"];
const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const SCHEMA = {
  type: "object",
  properties: {
    navn: { type: "string" },
    kategori: { type: "string", enum: CATEGORIES },
    merke: { type: ["string", "null"] },
    modell: { type: ["string", "null"] },
    tilstand: { type: "string", enum: CONDITIONS },
    verdi_nok: { type: "integer" },
    beskrivelse: { type: "string" },
    sikkerhet: { type: "number" },
  },
  required: ["navn", "kategori", "merke", "modell", "tilstand", "verdi_nok", "beskrivelse", "sikkerhet"],
  additionalProperties: false,
};

const PROMPT = `Du hjelper en person i Norge med å registrere eiendeler for forsikring og oversikt.
Se på bildet og identifiser hovedgjenstanden.
- navn: kort norsk navn
- merke og modell hvis du kan se eller med rimelig sikkerhet kjenne dem igjen, ellers null
- verdi_nok: anslått bruktverdi i norske kroner i dag
- beskrivelse: 1-2 setninger på norsk med kjennetegn som farge, materiale og størrelse
- sikkerhet: tall mellom 0 og 1 for hvor sikker identifiseringen er
Hvis du ikke ser noen tydelig gjenstand, sett sikkerhet lavt og forklar det i beskrivelse.`;

export class InputError extends Error {}

export function validateImage({ image, mediaType }) {
  if (typeof image !== "string" || image.length === 0) throw new InputError("Mangler bilde.");
  if (!MEDIA_TYPES.includes(mediaType)) throw new InputError("Bildeformatet støttes ikke.");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw new InputError("Bildet er ikke gyldig base64.");
  if (Math.floor(image.length * 3 / 4) > MAX_IMAGE_BYTES) throw new InputError("Bildet er for stort (maks 5 MB).");
}

let client;
function getClient() {
  client ??= new Anthropic();
  return client;
}

export async function identify({ image, mediaType }, anthropic = getClient()) {
  validateImage({ image, mediaType });
  const response = await anthropic.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema: SCHEMA },
    },
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
        { type: "text", text: PROMPT },
      ],
    }],
  });

  if (response.stop_reason === "refusal") {
    const err = new Error("Modellen avslo forespørselen.");
    err.status = 422;
    throw err;
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const result = JSON.parse(text);
  result.sikkerhet = Math.min(1, Math.max(0, Number(result.sikkerhet) || 0));
  result.verdi_nok = Math.max(0, Math.round(Number(result.verdi_nok) || 0));
  return result;
}
