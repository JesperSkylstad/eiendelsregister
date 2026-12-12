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
