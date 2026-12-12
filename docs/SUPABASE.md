# Lagre listen på brukeren din med Supabase (gratis)

Når dette er satt opp, logger du inn i appen med e-post og passord. Listen lagres i skyen og er den samme på telefon og PC. Bare du kan se den.

Det tar rundt 10 minutter.

## 1. Lag et Supabase-prosjekt

1. Gå til [supabase.com](https://supabase.com) og trykk **Start your project**. Logg inn med GitHub.
2. Trykk **New project**. Kall det `eiendelsregister`, velg region **Europe (Stockholm eller Frankfurt)** og finn på et databasepassord (du trenger det ikke senere, men ta vare på det).
3. Vent til prosjektet er klart (et par minutter).

## 2. Lag tabellen

1. I menyen til venstre, velg **SQL Editor** og **New query**.
2. Kopier alt fra [`supabase/schema.sql`](../supabase/schema.sql), lim det inn og trykk **Run**. Det skal stå «Success».

## 3. Fortell Supabase hvor appen ligger

1. Velg **Authentication** og så **URL Configuration**.
2. Sett **Site URL** til `https://eiendelsregister.onrender.com`.
3. Under **Redirect URLs**, legg til den samme adressen og trykk **Save**.

## 4. Kopier to verdier til Render

1. I Supabase, velg **Project Settings** og så **API Keys** (eller **Data API**).
2. Ha klar **Project URL** (noe som `https://abcd.supabase.co`) og den **publiserbare** nøkkelen (begynner med `sb_publishable_`, eller heter `anon public`).
   Bruk aldri nøkkelen som heter **secret** eller **service_role**.
3. Gå til [dashboard.render.com](https://dashboard.render.com), åpne tjenesten **eiendelsregister** og velg **Environment**.
4. Fyll inn:
   - **SUPABASE_URL**: Project URL
   - **SUPABASE_KEY**: den publiserbare nøkkelen
   - **ALLOWED_EMAILS**: e-postadressen du vil logge inn med. Bare disse kan bruke gjenkjenningen. Flere adresser skilles med komma.
5. Trykk **Save, rebuild, and deploy**.

## 5. Ta det i bruk

1. Åpne appen. Under «Mine eiendeler» står det nå et innloggingsskjema.
2. Skriv inn e-post og et passord, og trykk **Opprett konto**.
3. Trykk på lenken i e-posten fra Supabase. Logg så inn i appen.
4. Har du eiendeler fra før på telefonen, dukker det opp en knapp som flytter dem til brukeren din.
5. Logg inn med samme e-post og passord på PC-en, så ser du samme liste.

Når innlogging er på, trenger du ikke lenger APP_PASSWORD. Du kan la det stå, eller slette det i Render.

## Hvis noe ikke virker

- **«Du må logge inn først» når du gjenkjenner:** sjekk at e-posten din står i ALLOWED_EMAILS.
- **Bekreftelseslenken åpner feil side:** sjekk Site URL i steg 3.
- **Listen er tom etter innlogging:** sjekk at SQL-en i steg 2 ble kjørt uten feil.

## Utlån

Kjør også `supabase/laan.sql` i SQL Editor (etter `schema.sql`). Den lager tabellen for låneforespørsler.
Husk å legge inn e-postene til husstanden i tabellen `husstand` (se nederst i `schema.sql`).

## Push-varsler

Varsler om låneforespørsler bruker Web Push. Serveren lager nøklene selv ut fra `APP_PASSWORD`
(eller fra `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` hvis de er satt). Endres `APP_PASSWORD`, må hver enhet slå på varsler igjen.
På iPhone virker varsler bare når appen er lagt til på Hjem-skjermen (iOS 16.4 eller nyere).
