-- La husstandsmedlemmer se og invitere andre medlemmer i appen. Kjør etter schema.sql.
grant select, insert, delete on public.husstand to authenticated;
drop policy if exists "medlemmer ser husstanden" on public.husstand;
create policy "medlemmer ser husstanden" on public.husstand for select to authenticated using (public.i_husstand());
drop policy if exists "medlemmer inviterer" on public.husstand;
create policy "medlemmer inviterer" on public.husstand for insert to authenticated
  with check (public.i_husstand() and email = lower(email) and email like '%_@_%._%');
drop policy if exists "medlemmer fjerner" on public.husstand;
create policy "medlemmer fjerner" on public.husstand for delete to authenticated
  using (public.i_husstand() and email <> lower(auth.jwt() ->> 'email'));
