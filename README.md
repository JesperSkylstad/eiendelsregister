# Eiendelsregister

App for å kartlegge eiendeler: ta bilde av en ting, la KI (Claude) gjenkjenne den, og lagre den i et register med kategori, merke, tilstand, anslått verdi og plassering.

## Status

Første prototype er én HTML-fil (`index.html`) laget som en Claude-artifact. Den bruker artifact-plattformens funksjoner:

- `sample` (Claude med bilder) for gjenkjenning
- `db` + `user` for privat lagring per bruker
- `localStorage` som reserve når de ikke er tilgjengelige

Kjørt utenfor claude.ai fungerer siden med manuell utfylling og lokal lagring, men uten KI-gjenkjenning. For en frittstående app må gjenkjenningen flyttes til en egen backend som kaller Claude API.

## Plan

Se plandokumentet i prosjektet. Kort: PWA først, Claude vision for gjenkjenning, Supabase/Firebase eller lokal lagring som database.
