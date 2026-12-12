-- Kjør dette én gang i Supabase: SQL Editor -> New query -> lim inn -> Run.
create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  navn text not null,
  kategori text,
  merke text,
  verdi integer not null default 0,
  tilstand text,
  rom text,
  aar integer,
  beskrivelse text,
  bilde text,            -- lite miniatyrbilde som data-URL
  lagret timestamptz not null default now()
);

create index if not exists items_user_lagret on public.items (user_id, lagret desc);

-- Bare eieren kan se og endre sine egne eiendeler.
alter table public.items enable row level security;

drop policy if exists "egne eiendeler" on public.items;
create policy "egne eiendeler" on public.items
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Gi innloggede brukere tilgang til tabellen (radtilgangen over begrenser til egne rader)
grant select, insert, update, delete on public.items to authenticated;

-- Utlån: eiendeler merket «til utlån» kan ses (ikke endres) av de andre i husstanden.
alter table public.items add column if not exists utlan boolean not null default false;
alter table public.items add column if not exists eier text default (auth.jwt() ->> 'email');
update public.items i set eier = u.email from auth.users u where u.id = i.user_id and i.eier is null;

-- Hvem som hører til husstanden. Legg inn e-postene (små bokstaver), f.eks.:
-- insert into public.husstand (email) values ('deg@eksempel.no'), ('annen@eksempel.no') on conflict do nothing;
create table if not exists public.husstand (email text primary key);
alter table public.husstand enable row level security;

create or replace function public.i_husstand() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.husstand where email = lower(auth.jwt() ->> 'email')) $$;
revoke execute on function public.i_husstand() from public;
grant execute on function public.i_husstand() to authenticated;

drop policy if exists "utlan i husstanden" on public.items;
create policy "utlan i husstanden" on public.items
  for select to authenticated
  using (utlan and public.i_husstand());

-- Kvittering og garanti. Kvitteringsbildet hentes bare når det skal vises.
alter table public.items add column if not exists kvittering text;
alter table public.items add column if not exists garanti_til date;
alter table public.items add column if not exists har_kvittering boolean generated always as (kvittering is not null) stored;
