-- That One Drawer: cloud saves for The Arcade.
-- Run once in Supabase (the same project as the Recipe Box):
-- SQL Editor > New query > paste all of this > Run.
-- Safe to run again. It only adds a new table; recipes and pantries are untouched.

create table if not exists public.game_saves (
  user_id    uuid not null references auth.users(id) on delete cascade default auth.uid(),
  game       text not null check (char_length(game) between 1 and 40),
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, game)
);

alter table public.game_saves enable row level security;

-- Each person can only see and change their own saves.
drop policy if exists "read own saves"   on public.game_saves;
drop policy if exists "insert own saves" on public.game_saves;
drop policy if exists "update own saves" on public.game_saves;
drop policy if exists "delete own saves" on public.game_saves;

create policy "read own saves"   on public.game_saves for select to authenticated using (auth.uid() = user_id);
create policy "insert own saves" on public.game_saves for insert to authenticated with check (auth.uid() = user_id);
create policy "update own saves" on public.game_saves for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "delete own saves" on public.game_saves for delete to authenticated using (auth.uid() = user_id);

-- Keep a single save small (256 KB) so the free tier stays roomy.
alter table public.game_saves drop constraint if exists game_saves_size;
alter table public.game_saves add constraint game_saves_size check (pg_column_size(data) < 262144);

grant select, insert, update, delete on public.game_saves to authenticated;
