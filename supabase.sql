-- Citador: tabla de bibliotecas sincronizadas (una fila por usuario).
-- Pega todo esto en Supabase → SQL Editor → New query y pulsa Run.

create table if not exists public.libraries (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null,
  rev        integer not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.libraries enable row level security;

-- Cada usuario solo puede ver y modificar su propia biblioteca.
drop policy if exists "leer la propia biblioteca" on public.libraries;
create policy "leer la propia biblioteca" on public.libraries
  for select using (auth.uid() = user_id);

drop policy if exists "crear la propia biblioteca" on public.libraries;
create policy "crear la propia biblioteca" on public.libraries
  for insert with check (auth.uid() = user_id);

drop policy if exists "modificar la propia biblioteca" on public.libraries;
create policy "modificar la propia biblioteca" on public.libraries
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "borrar la propia biblioteca" on public.libraries;
create policy "borrar la propia biblioteca" on public.libraries
  for delete using (auth.uid() = user_id);
