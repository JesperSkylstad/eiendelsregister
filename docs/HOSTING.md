# Legge appen på nett med Render (gratis)

Render kjører serveren gratis. Den sovner etter 15 minutter uten bruk, så første åpning etter en pause tar rundt ett minutt. Etter det går det fort.

Du trenger bare å betale for Claude API-et. 5 dollar holder til flere tusen bilder med Haiku.

## 1. Lag en ny API-nøkkel

1. Gå til [console.anthropic.com](https://console.anthropic.com) og logg inn.
2. Under **API Keys**: slett nøkler du har delt et annet sted, og trykk **Create Key**. Kall den `eiendelsregister`.
3. Kopier nøkkelen og ha den klar. Ikke lim den inn i chatter, e-post eller kode.
4. Under **Billing**: legg inn 5 dollar og slå **av** automatisk påfylling. Da kan du aldri bruke mer enn det du har lagt inn.

## 2. Slå sammen koden

Åpne pull requesten på GitHub og trykk **Merge pull request**, så ligger alt på `main`.

## 3. Opprett tjenesten på Render

1. Gå til [render.com](https://render.com) og velg **Sign in with GitHub**.
2. Gi Render tilgang til repoet `eiendelsregister` når GitHub spør (du kan velge bare dette repoet).
3. Trykk **New** og velg **Blueprint**.
4. Velg repoet `eiendelsregister`. Render finner `render.yaml` selv.
5. Render ber deg fylle inn to verdier:
   - **ANTHROPIC_API_KEY**: lim inn nøkkelen fra steg 1.
   - **APP_PASSWORD**: finn på et passord. Det må skrives inn i appen før den kan gjenkjenne bilder, så ingen andre kan bruke kredittene dine.
6. Trykk **Apply** og vent til det står **Live** (et par minutter).

## 4. Ta den i bruk

1. Åpne adressen Render viser, noe som `https://eiendelsregister-xxxx.onrender.com`.
2. Første gang du trykker **Gjenkjenn med KI**, skriver du inn passordet fra steg 3. Appen husker det.
3. På mobilen: åpne adressen og velg **Legg til på Hjem-skjerm** (iPhone: Del-knappen, Android: menyen med tre prikker).

## Endre noe senere

I Render, under tjenesten og **Environment**:

- `CLAUDE_MODEL`: sett til `claude-opus-5-5` for bedre gjenkjenning av merke og modell (dyrere).
- `MAX_PER_HOUR`: hvor mange bilder som kan analyseres per time.
- Bytt nøkkel eller passord når du vil. Render starter tjenesten på nytt av seg selv.

Hver gang noe slås sammen til `main` på GitHub, oppdaterer Render appen automatisk.

## Viktig å vite

Uten innlogging lagres eiendelene bare på telefonen eller nettleseren du bruker. Se [SUPABASE.md](SUPABASE.md) for å lagre dem på brukeren din.
