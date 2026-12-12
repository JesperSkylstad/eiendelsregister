-- Låneforespørsler. Kjør etter schema.sql.
-- ventende -> godkjent -> levert, eller ventende -> avslatt. Låneren kan trekke en ventende forespørsel.
create table if not exists public.laan (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items (id) on delete cascade,
  eier_id uuid not null references auth.users (id) on delete cascade,
  eier_email text,
  laaner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  laaner_email text default (auth.jwt() ->> 'email'),
  navn text not null,           -- navnet på tingen da forespørselen ble sendt
  status text not null default 'ventende' check (status in ('ventende', 'godkjent', 'avslatt', 'levert')),
  opprettet timestamptz not null default now(),
  besvart timestamptz
);

create index if not exists laan_eier on public.laan (eier_id, opprettet desc);
create index if not exists laan_laaner on public.laan (laaner_id, opprettet desc);
-- Én åpen forespørsel per person og ting, og bare ett godkjent lån av en ting om gangen.
create unique index if not exists laan_en_aapen on public.laan (item_id, laaner_id) where status in ('ventende', 'godkjent');
create unique index if not exists laan_en_utlant on public.laan (item_id) where status = 'godkjent';

alter table public.laan enable row level security;
grant select, insert, delete on public.laan to authenticated;
grant update (status, besvart) on public.laan to authenticated;

drop policy if exists "se egne lan" on public.laan;
create policy "se egne lan" on public.laan for select to authenticated
  using (laaner_id = auth.uid() or eier_id = auth.uid());

-- Man kan bare be om å låne andres ting som er merket til utlån, og bare innen husstanden.
drop policy if exists "be om lan" on public.laan;
create policy "be om lan" on public.laan for insert to authenticated
  with check (
    laaner_id = auth.uid() and status = 'ventende' and public.i_husstand()
    and exists (select 1 from public.items i where i.id = item_id and i.utlan and i.user_id = eier_id and i.user_id <> auth.uid())
  );

-- Eieren svarer (godkjent/avslatt) og markerer som levert.
drop policy if exists "eier svarer" on public.laan;
create policy "eier svarer" on public.laan for update to authenticated
  using (eier_id = auth.uid()) with check (eier_id = auth.uid());

-- Låneren kan trekke en forespørsel som ikke er besvart.
drop policy if exists "trekk forespørsel" on public.laan;
create policy "trekk forespørsel" on public.laan for delete to authenticated
  using (laaner_id = auth.uid() and status = 'ventende');

-- Når låneren trenger tingen til (valgfritt).
alter table public.laan add column if not exists til_dato date;

-- Push-varsler: én rad per enhet som har slått på varsler.
create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  opprettet timestamptz not null default now()
);
alter table public.push_subs enable row level security;
grant select, insert, update, delete on public.push_subs to authenticated;
drop policy if exists "egne varsler" on public.push_subs;
create policy "egne varsler" on public.push_subs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Gir serveren enhetene til den andre parten i et lån, men bare hvis den som spør er part i lånet.
create or replace function public.push_targets(p_laan uuid)
  returns table (endpoint text, p256dh text, auth text)
  language sql stable security definer set search_path = ''
  as $$
    select s.endpoint, s.p256dh, s.auth
    from public.laan l join public.push_subs s
      on s.user_id = case when auth.uid() = l.laaner_id then l.eier_id when auth.uid() = l.eier_id then l.laaner_id end
    where l.id = p_laan
  $$;
revoke execute on function public.push_targets(uuid) from public;
grant execute on function public.push_targets(uuid) to authenticated;

-- Påminnelser om frist: 'for' = påminnet dagen før, 'sen' = varslet om passert frist. Skrives av serveren.
alter table public.laan add column if not exists paaminnet text;
