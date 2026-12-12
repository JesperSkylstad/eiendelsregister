-- Bildekreditt: hver bruker har et antall bilder igjen. Nye brukere får en gratis startpakke.
-- Påfylling skjer bare fra serveren (med service-nøkkelen) etter betalt Vipps-kjøp.
create table if not exists public.kreditt (
  user_id uuid primary key references auth.users (id) on delete cascade,
  bilder integer not null default 0 check (bilder >= 0),
  oppdatert timestamptz not null default now()
);
alter table public.kreditt enable row level security;
grant select on public.kreditt to authenticated;
drop policy if exists "egen kreditt" on public.kreditt;
create policy "egen kreditt" on public.kreditt for select to authenticated using (user_id = auth.uid());

-- Kjøp via Vipps. Skrives bare av serveren.
create table if not exists public.kjop (
  reference text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  belop_ore integer not null,
  bilder integer not null,
  status text not null default 'startet' check (status in ('startet', 'betalt', 'avbrutt')),
  opprettet timestamptz not null default now(),
  betalt timestamptz
);
alter table public.kjop enable row level security;
grant select on public.kjop to authenticated;
drop policy if exists "egne kjop" on public.kjop;
create policy "egne kjop" on public.kjop for select to authenticated using (user_id = auth.uid());

-- Saldo for innlogget bruker. Oppretter startpakken første gang.
create or replace function public.min_kreditt(startpakke integer default 1000) returns integer
  language plpgsql security definer set search_path = ''
  as $$
  declare n integer;
  begin
    if auth.uid() is null then raise exception 'ikke innlogget'; end if;
    insert into public.kreditt (user_id, bilder) values (auth.uid(), least(greatest(startpakke, 0), 1000)) on conflict (user_id) do nothing;
    select bilder into n from public.kreditt where user_id = auth.uid();
    return n;
  end $$;
revoke execute on function public.min_kreditt(integer) from public;
grant execute on function public.min_kreditt(integer) to authenticated;

-- Trekker ett bilde. Returnerer ny saldo, eller -1 hvis det er tomt.
create or replace function public.bruk_bilde() returns integer
  language plpgsql security definer set search_path = ''
  as $$
  declare n integer;
  begin
    update public.kreditt set bilder = bilder - 1, oppdatert = now() where user_id = auth.uid() and bilder > 0 returning bilder into n;
    return coalesce(n, -1);
  end $$;
revoke execute on function public.bruk_bilde() from public;
grant execute on function public.bruk_bilde() to authenticated;

-- Fullfører et betalt kjøp én gang (trygt å kalle flere ganger). Bare for serveren.
create or replace function public.fullfor_kjop(ref text) returns integer
  language plpgsql security definer set search_path = ''
  as $$
  declare uid uuid; b integer; n integer;
  begin
    update public.kjop set status = 'betalt', betalt = now() where reference = ref and status = 'startet' returning user_id, bilder into uid, b;
    if uid is null then
      select bilder into n from public.kreditt where user_id = (select user_id from public.kjop where reference = ref);
      return coalesce(n, 0);
    end if;
    insert into public.kreditt (user_id, bilder) values (uid, b)
      on conflict (user_id) do update set bilder = public.kreditt.bilder + excluded.bilder, oppdatert = now()
      returning bilder into n;
    return n;
  end $$;
revoke execute on function public.fullfor_kjop(text) from public, anon, authenticated;
grant execute on function public.fullfor_kjop(text) to service_role;

-- Kjøp beholdes i fem år for regnskapet, også når kontoen slettes, men uten kobling til brukeren.
alter table public.kjop alter column user_id drop not null;
alter table public.kjop drop constraint if exists kjop_user_id_fkey;
alter table public.kjop add constraint kjop_user_id_fkey foreign key (user_id) references auth.users (id) on delete set null;

-- Serveren (service-nøkkelen) trenger tabelltilgang for kjøp, påminnelser og kontosletting.
grant select, insert, update, delete on public.kjop, public.kreditt, public.laan, public.push_subs, public.husstand, public.items to service_role;
