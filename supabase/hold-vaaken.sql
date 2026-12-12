-- Holder Render-serveren våken: Supabase pinger den hvert 10. minutt (gratis).
-- Render gir 750 gratis timer i måneden, nok til at én tjeneste kan kjøre hele døgnet.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('hold-appen-vaaken', '*/10 * * * *', $$select net.http_get('https://eiendelsregister.onrender.com/api/health')$$);
-- Slå av igjen: select cron.unschedule('hold-appen-vaaken');
