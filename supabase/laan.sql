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
