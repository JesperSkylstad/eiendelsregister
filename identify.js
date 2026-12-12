import Anthropic from "@anthropic-ai/sdk";

export const CATEGORIES = [
  "Elektronikk", "Møbler", "Hvitevarer", "Klær og sko", "Smykker og klokker",
  "Kunst og interiør", "Sport og fritid", "Verktøy", "Kjøkkenutstyr",
  "Instrumenter", "Bøker og media", "Kjøretøy", "Annet",
];
export const CONDITIONS = ["Ny", "Som ny", "Pent brukt", "Brukt", "Slitt"];
const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const MAX_ITEMS = 30;

const ITEM = {
  type: "object",
  properties: {
    navn: { type: "string" },
    antall: { type: "integer" },
    kategori: { type: "string", enum: CATEGORIES },
    merke: { type: ["string", "null"] },
    modell: { type: ["string", "null"] },
    tilstand: { type: "string", enum: CONDITIONS },
    verdi_nok: { type: "integer" },
    beskrivelse: { type: "string" },
    sikkerhet: { type: "number" },
    boks: {
      type: "object",
      properties: { x1: { type: "integer" }, y1: { type: "integer" }, x2: { type: "integer" }, y2: { type: "integer" } },
      required: ["x1", "y1", "x2", "y2"],
      additionalProperties: false,
    },
  },
  required: ["navn", "antall", "kategori", "merke", "modell", "tilstand", "verdi_nok", "beskrivelse", "sikkerhet", "boks"],
  additionalProperties: false,
};

const SCHEMA = {
  type: "object",
  properties: { gjenstander: { type: "array", items: ITEM } },
  required: ["gjenstander"],
  additionalProperties: false,
};

// «Én ting»: bare hovedtingen i bildet, uten ramme. Kortere svar, så det går raskere.
function promptOne() {
  return `Du hjelper en person i Norge med å registrere eiendeler for forsikring og oversikt.
Bildet viser én eiendel. Beskriv bare denne ene tingen (den som er tydeligst i midten eller størst), og returner nøyaktig én oppføring.
- navn: det mest presise produktnavnet du kan gi. Kjenner du igjen merke eller modell (også ut fra form og design), bruk det i navnet, f.eks. «Apple AirPods Pro (2. generasjon)».
- antall: 1 med mindre det tydelig er flere like
- merke og modell hvis du kan se eller kjenne dem igjen, ellers null
- verdi_nok: anslått bruktverdi i norske kroner per stykk i dag
- beskrivelse: én kort setning på norsk
- sikkerhet: tall mellom 0 og 1
- boks: sett x1=0, y1=0, x2=0, y2=0`;
}

function prompt(width, height) {
  const size = width && height ? `Bildet er ${width} x ${height} piksler. ` : "";
  return `Du hjelper en person i Norge med å registrere eiendeler for forsikring og oversikt.
Finn ALLE eiendeler i bildet som er verdt å registrere: møbler, elektronikk, hvitevarer, verktøy, kunst, instrumenter, sportsutstyr og lignende.
Ta ikke med vegger, gulv, vinduer, dører, fastmonterte ting, mat eller ting med svært lav verdi (kabler, papir, småting under 100 kr), med mindre det er det eneste i bildet.
Like ting som står sammen (f.eks. fire like stoler) blir én oppføring med antall. Maks ${MAX_ITEMS} oppføringer, viktigst og mest verdifullt først.
For hver gjenstand:
- navn: det mest presise produktnavnet du kan gi, uten antall. Kjenner du igjen merke eller modell (også ut fra formen og designet alene, f.eks. et kjent ladeetui, en telefon eller en designerstol), bruk det i navnet, f.eks. «Apple AirPods Pro (2. generasjon)» eller «iPhone 15 Pro». Bruk et generelt norsk navn bare når du ikke kjenner igjen produktet.
- antall: hvor mange like det er
- merke og modell hvis du kan se eller med rimelig sikkerhet kjenne dem igjen på logo, form eller design, ellers null
- verdi_nok: anslått bruktverdi i norske kroner per stykk i dag
- beskrivelse: én setning på norsk med kjennetegn som farge, materiale og størrelse
- sikkerhet: tall mellom 0 og 1 for hvor sikker identifiseringen er
- boks: rammen rundt gjenstanden i absolutte piksler i bildet, x1,y1 øverst til venstre og x2,y2 nederst til høyre. ${size}
Finner du ingen eiendeler, returner en tom liste.`;
}

export class InputError extends Error {}

export function validateImage({ image, mediaType, width, height, mode }) {
  if (mode != null && mode !== "en" && mode !== "flere") throw new InputError("Ugyldig modus.");
  for (const v of [width, height]) if (v != null && !(Number.isInteger(v) && v > 0 && v <= 10000)) throw new InputError("Ugyldig bildestørrelse.");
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

// Haiku er billigst (noen få øre per bilde). Sett CLAUDE_MODEL=claude-opus-5-5 for best kvalitet.
export const DEFAULT_MODEL = "claude-haiku-5-5";
// Disse godtar thinking: disabled (på effort high eller lavere). Uten tenking svarer modellen mye raskere,
// og for å kjenne igjen ting på et bilde trengs den ikke.
const NO_THINKING_MODELS = ["claude-haiku-5-5", "claude-opus-5", "claude-sonnet-5"];
const speed = (model) => NO_THINKING_MODELS.includes(model) ? { thinking: { type: "disabled" } } : {};
// Server-side fallback ved avslag finnes for disse, ikke for Haiku.
const FALLBACK_MODELS = ["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"];

export function requestParams({ image, mediaType, width, height, mode }, model = process.env.CLAUDE_MODEL || DEFAULT_MODEL) {
  const params = {
    model,
    max_tokens: 8000,
    ...speed(model),
    output_config: {
      effort: "low",
      format: { type: "json_schema", schema: SCHEMA },
    },
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
        { type: "text", text: mode === "en" ? promptOne() : prompt(width, height) },
      ],
    }],
  };
  if (FALLBACK_MODELS.includes(model)) {
    params.betas = ["server-side-fallback-2026-07-01"];
    params.fallbacks = "default";
  }
  return params;
}

export async function identify(input, anthropic = getClient()) {
  validateImage(input);
  const response = await anthropic.beta.messages.create(requestParams(input));

  if (response.stop_reason === "refusal") {
    const err = new Error("Modellen avslo forespørselen.");
    err.status = 422;
    throw err;
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const list = normalize(JSON.parse(text), input);
  return { gjenstander: input.mode === "en" ? list.slice(0, 1).map((g) => ({ ...g, boks: null })) : list };
}

const ESTIMATE_SCHEMA = {
  type: "object",
  properties: { verdi_nok: { type: "integer" }, kategori: { type: "string", enum: CATEGORIES } },
  required: ["verdi_nok", "kategori"],
  additionalProperties: false,
};

export function validateEstimate({ navn, merke, tilstand }) {
  if (typeof navn !== "string" || !navn.trim() || navn.length > 200) throw new InputError("Mangler navn.");
  if (merke != null && (typeof merke !== "string" || merke.length > 200)) throw new InputError("Ugyldig merke.");
  if (tilstand != null && !CONDITIONS.includes(tilstand)) throw new InputError("Ugyldig tilstand.");
}

export function estimateParams({ navn, merke, tilstand }, model = process.env.CLAUDE_MODEL || DEFAULT_MODEL) {
  const ting = [navn.trim(), merke?.trim() && !navn.toLowerCase().includes(merke.trim().toLowerCase()) ? `(merke/modell: ${merke.trim()})` : ""].filter(Boolean).join(" ");
  const params = {
    model,
    max_tokens: 1000,
    ...speed(model),
    output_config: { effort: "low", format: { type: "json_schema", schema: ESTIMATE_SCHEMA } },
    messages: [{
      role: "user",
      content: `Anslå bruktverdien i norske kroner per stykk i dag for denne eiendelen i tilstand «${tilstand || "Brukt"}», slik den typisk selges brukt i Norge (f.eks. på Finn.no). Velg også kategori.\nEiendel: ${JSON.stringify(ting)}`,
    }],
  };
  if (FALLBACK_MODELS.includes(model)) {
    params.betas = ["server-side-fallback-2026-07-01"];
    params.fallbacks = "default";
  }
  return params;
}

// Ny pris når brukeren har rettet navnet. Bare tekst, så det koster nesten ingenting.
export async function estimate(input, anthropic = getClient()) {
  validateEstimate(input);
  const response = await anthropic.beta.messages.create(estimateParams(input));
  if (response.stop_reason === "refusal") {
    const err = new Error("Modellen avslo forespørselen.");
    err.status = 422;
    throw err;
  }
  const r = JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
  return {
    verdi_nok: Math.max(0, Math.round(Number(r.verdi_nok) || 0)),
    kategori: CATEGORIES.includes(r.kategori) ? r.kategori : "Annet",
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

export function normalize(result, { width, height } = {}) {
  const list = Array.isArray(result?.gjenstander) ? result.gjenstander : [];
  return list.slice(0, MAX_ITEMS).map((g) => {
    const out = {
      ...g,
      antall: Math.max(1, clamp(g.antall, 1, 999)),
      verdi_nok: Math.max(0, Math.round(Number(g.verdi_nok) || 0)),
      sikkerhet: Math.min(1, Math.max(0, Number(g.sikkerhet) || 0)),
      kategori: CATEGORIES.includes(g.kategori) ? g.kategori : "Annet",
      tilstand: CONDITIONS.includes(g.tilstand) ? g.tilstand : "Brukt",
    };
    const b = g.boks;
    if (b && width && height) {
      const x1 = clamp(Math.min(b.x1, b.x2), 0, width), x2 = clamp(Math.max(b.x1, b.x2), 0, width);
      const y1 = clamp(Math.min(b.y1, b.y2), 0, height), y2 = clamp(Math.max(b.y1, b.y2), 0, height);
      out.boks = x2 - x1 >= 4 && y2 - y1 >= 4 ? { x1, y1, x2, y2 } : null;
    } else out.boks = null;
    return out;
  });
}
