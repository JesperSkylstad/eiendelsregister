-- Samtykke, anonym bruksstatistikk, innsikt og sletting av konto. Kjør etter schema.sql og laan.sql.

-- Samtykke per bruker. «deling» = lov til å bruke eiendelene i anonymisert, samlet statistikk som kan deles/selges.
create table if not exists public.samtykke (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  vilkaar boolean not null default false,     -- godtatt personvernerklæringen
  deling boolean not null default false,      -- anonymisert statistikk om eiendelene
  oppdatert timestamptz not null default now()
);
alter table public.samtykke enable row level security;
grant select, insert, update on public.samtykke to authenticated;
drop policy if exists "eget samtykke" on public.samtykke;
create policy "eget samtykke" on public.samtykke for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Anonym bruksstatistikk: ingen bruker-id, ingen e-post, ingen informasjonskapsler.
-- «okt» er et tilfeldig tall som byttes hver gang appen åpnes.
create table if not exists public.hendelser (
  id bigint generated always as identity primary key,
  tid timestamptz not null default now(),
  hendelse text not null check (char_length(hendelse) <= 40),
  okt text check (char_length(okt) <= 40),
  detalj jsonb check (pg_column_size(detalj) <= 500)
);
create index if not exists hendelser_tid on public.hendelser (tid desc);
alter table public.hendelser enable row level security;
grant insert on public.hendelser to anon, authenticated;
drop policy if exists "alle kan logge" on public.hendelser;
create policy "alle kan logge" on public.hendelser for insert to anon, authenticated with check (true);

-- Hvem som er admin (ser innsikten). Legg inn e-posten din her i SQL Editor:
-- insert into public.admin (email) values ('deg@eksempel.no');
create table if not exists public.admin (email text primary key);
alter table public.admin enable row level security;

create or replace function public.er_admin() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.admin where email = lower(auth.jwt() ->> 'email')) $$;
revoke execute on function public.er_admin() from public;
grant execute on function public.er_admin() to authenticated;

-- Innsikt: samlet og anonymisert. Bare brukere som har sagt ja til deling, ingen rom, navn eller beskrivelser,
-- og bare grupper med minst 5 ulike brukere (så ingen enkeltpersoner kan kjennes igjen).
create or replace function public.innsikt(gruppering text default 'kategori')
  returns table (gruppe text, brukere bigint, antall bigint, snittverdi numeric, medianverdi numeric, snitt_kjopsaar numeric, andel_til_utlan numeric)
  language plpgsql stable security definer set search_path = ''
  as $$
  begin
    if not public.er_admin() then raise exception 'ikke tilgang'; end if;
    return query
      select g.gruppe, count(distinct g.user_id), count(*), round(avg(g.verdi)), round(percentile_cont(0.5) within group (order by g.verdi)::numeric),
             round(avg(g.aar), 1), round(avg(case when g.utlan then 1 else 0 end) * 100, 1)
      from (
        select i.user_id, i.verdi, i.aar, i.utlan,
               case gruppering
                 when 'merke' then nullif(lower(split_part(trim(i.merke), ' ', 1)), '')
                 when 'tilstand' then i.tilstand
                 else i.kategori end as gruppe
        from public.items i join public.samtykke s on s.user_id = i.user_id and s.deling
      ) g
      where g.gruppe is not null
      group by g.gruppe
      having count(distinct g.user_id) >= 5
      order by count(*) desc;
  end $$;
revoke execute on function public.innsikt(text) from public;
grant execute on function public.innsikt(text) to authenticated;

-- Bruksstatistikk per dag og hendelse siste 30 dager.
create or replace function public.bruk() returns table (dag date, hendelse text, antall bigint, okter bigint)
  language plpgsql stable security definer set search_path = ''
  as $$
  begin
    if not public.er_admin() then raise exception 'ikke tilgang'; end if;
    return query select h.tid::date, h.hendelse, count(*), count(distinct h.okt)
      from public.hendelser h where h.tid > now() - interval '30 days'
      group by 1, 2 order by 1 desc, 3 desc;
  end $$;
revoke execute on function public.bruk() from public;
grant execute on function public.bruk() to authenticated;

-- Nøkkeltall for admin: brukere, eiendeler, andel som deler.
create or replace function public.nokkeltall() returns table (brukere bigint, med_deling bigint, eiendeler bigint, samlet_verdi bigint)
  language plpgsql stable security definer set search_path = ''
  as $$
  begin
    if not public.er_admin() then raise exception 'ikke tilgang'; end if;
    return query select (select count(*) from auth.users), (select count(*) from public.samtykke where deling),
      (select count(*) from public.items), (select coalesce(sum(verdi), 0)::bigint from public.items);
  end $$;
revoke execute on function public.nokkeltall() from public;
grant execute on function public.nokkeltall() to authenticated;

-- Slett kontoen min og alt som hører til den.
create or replace function public.slett_meg() returns void
  language plpgsql security definer set search_path = ''
  as $$
  declare uid uuid := auth.uid(); mail text := lower(auth.jwt() ->> 'email');
  begin
    if uid is null then raise exception 'ikke innlogget'; end if;
    delete from public.laan where laaner_id = uid or eier_id = uid;
    delete from public.items where user_id = uid;
    delete from public.push_subs where user_id = uid;
    delete from public.samtykke where user_id = uid;
    delete from public.husstand where email = mail;
    delete from auth.users where id = uid;
  end $$;
revoke execute on function public.slett_meg() from public;
grant execute on function public.slett_meg() to authenticated;
