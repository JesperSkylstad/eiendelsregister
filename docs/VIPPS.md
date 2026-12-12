# Bildekreditt og påfylling med Vipps

Hver bruker har et antall bilder. Nye brukere får en gratis startpakke (`STARTPAKKE`, standard 1000).
Ett bilde trekkes først når gjenkjenningen har lyktes. Alle innloggede brukere trekkes likt, også de i `ALLOWED_EMAILS`. Bare innlogging med `APP_PASSWORD` (uten konto) har ingen saldo.

Pakkene er priset etter faktisk kostnad: Vipps-gebyret (2,99 % + 1 kr for Betalingsintegrasjon) trekkes fra, og resten deles på 1 øre per bilde
(Haiku koster rundt 0,6 øre per bilde; resten er buffer for valuta og store bilder):

| Pris | Bilder |
|---|---|
| 20 kr | 1 840 |
| 50 kr | 4 750 |
| 100 kr | 9 601 |

## Slik slår du det på

1. **Vipps-avtale:** Søk om «Betaling på nett» hos Vipps MobilePay (portal.vippsmobilepay.com). Det krever et organisasjonsnummer (enkeltpersonforetak holder).
2. **Nøkler:** I Vipps-portalen finner du `client_id`, `client_secret`, `Ocp-Apim-Subscription-Key` og salgsstedsnummeret (MSN). Start med test-nøklene.
3. **Supabase:** Kjør `supabase/kreditt.sql` i SQL Editor (allerede gjort for appen i drift). Kopier service-nøkkelen (Project Settings → API keys → secret).
4. **Render → Environment**, legg inn selv (aldri i chat):
   - `KREDITT=on`
   - `SELGER_NAVN`, `SELGER_ORGNR`, `SELGER_ADRESSE`, `SELGER_EPOST` (og ev. `SELGER_TELEFON`) – vises på /om og /salgsbetingelser, som Vipps krever
   - `SUPABASE_SERVICE_KEY` (secret-nøkkelen fra Supabase)
   - `VIPPS_CLIENT_ID`, `VIPPS_CLIENT_SECRET`, `VIPPS_SUBSCRIPTION_KEY`, `VIPPS_MSN`
   - `VIPPS_TEST=true` mens du tester, `false` når du går i drift
5. Test med Vipps sin test-app, og bytt til produksjonsnøkler og `VIPPS_TEST=false` når alt virker.

Uten `KREDITT=on` virker appen som før, uten saldo.
