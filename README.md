# Eiendelsregister

App for å kartlegge eiendeler: ta bilde av en ting, la Claude gjenkjenne den, og lagre den i et register med kategori, merke, tilstand, anslått verdi og plassering.

## Slik er den bygget

- **`public/`**: installerbar nettapp (PWA). Kamera via filvelgeren på mobil, lagring i IndexedDB på enheten, CSV-eksport, fungerer offline (unntatt gjenkjenning).
- **`server.js` + `identify.js`**: liten Node/Express-server som serverer appen og har ett endepunkt, `POST /api/identify`. Den sender bildet til Claude (`claude-opus-5-5`) og får tilbake strukturert JSON (navn, kategori, merke, modell, tilstand, verdi i kr, beskrivelse, sikkerhet). API-nøkkelen ligger bare på serveren.
- **`prototype/`**: første versjon laget som Claude-artifact, beholdt som referanse.

## Kjøre lokalt

Krever Node 20.12 eller nyere.

```sh
npm install
ant auth login          # eller: cp .env.example .env og sett ANTHROPIC_API_KEY
npm start               # http://localhost:3000
npm test
```

For å teste på mobilen må appen ligge bak HTTPS (krav for PWA og service worker). Lokalt kan du bruke en tunnel, eller deploye serveren til en vertstjeneste.

## API

`POST /api/identify` med `{ "image": "<base64>", "mediaType": "image/jpeg" }` (maks 5 MB).
Svar: `{ navn, kategori, merke, modell, tilstand, verdi_nok, beskrivelse, sikkerhet }`.

## Videre

- Synkronisering mellom enheter og innlogging (f.eks. Supabase).
- Flere bilder per ting (kvittering, serienummer), garantidato.
- PDF-rapport for forsikring.
