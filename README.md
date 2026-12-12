# Eiendelsregister

App for å kartlegge eiendeler: ta bilde av en ting, la Claude gjenkjenne den, og lagre den i et register med kategori, merke, tilstand, anslått verdi og plassering.

## Slik er den bygget

- **`public/`**: installerbar nettapp (PWA). Kamera via filvelgeren på mobil, lagring på brukeren din i Supabase (eller lokalt i IndexedDB uten innlogging), CSV-eksport, fungerer offline (unntatt gjenkjenning).
- **`server.js` + `identify.js`**: liten Node/Express-server som serverer appen og har ett endepunkt, `POST /api/identify`. Den sender bildet til Claude (standard `claude-haiku-5-5`, kan byttes med `CLAUDE_MODEL`) og får tilbake strukturert JSON (navn, kategori, merke, modell, tilstand, verdi i kr, beskrivelse, sikkerhet). API-nøkkelen ligger bare på serveren, og `APP_PASSWORD` hindrer andre i å bruke den.
- **`prototype/`**: første versjon laget som Claude-artifact, beholdt som referanse.

## Kjøre lokalt

Krever Node 20.12 eller nyere.

```sh
npm install
ant auth login          # eller: cp .env.example .env og sett ANTHROPIC_API_KEY
npm start               # http://localhost:3000
npm test
```

## Legge den på nett

Se [docs/HOSTING.md](docs/HOSTING.md) for steg-for-steg-oppskrift med Render (gratis). `render.yaml` har oppsettet.

Innlogging og synk mellom enheter: [docs/SUPABASE.md](docs/SUPABASE.md). Databasen settes opp med `supabase/schema.sql`.

## API

`POST /api/identify` med `{ "image": "<base64>", "mediaType": "image/jpeg" }` (maks 5 MB) og header `x-app-password` når `APP_PASSWORD` er satt.
Valgfritt `width` og `height` (piksler) gir riktige rammer.
Svar: `{ gjenstander: [{ navn, antall, kategori, merke, modell, tilstand, verdi_nok, beskrivelse, sikkerhet, boks: { x1, y1, x2, y2 } | null }] }`. Ett bilde kan gi mange gjenstander.

## Videre

- Flere bilder per ting (kvittering, serienummer), garantidato.
- PDF-rapport for forsikring.
