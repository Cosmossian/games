-- That One Drawer: shared leaderboards for The Arcade (Crumb Patrol's Daily Run).
-- Run once in Supabase (same project as the Recipe Box and game saves):
-- SQL Editor > New query > paste all of this > Run. Safe to run again.
-- Everyone (even signed out) can READ the boards. Only signed-in players can post,
-- and only their own row. Names are what players type; emails are never stored here.

create table if not exists public.arcade_scores (
  user_id    uuid not null references auth.users(id) on delete cascade default auth.uid(),
  board      text not null check (char_length(board) between 1 and 60),
  name       text not null check (char_length(name) between 1 and 24),
  score      bigint not null check (score >= 0),
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, board)
);

create index if not exists arcade_scores_board_score on public.arcade_scores (board, score desc);

alter table public.arcade_scores enable row level security;

drop policy if exists "anyone can read scores" on public.arcade_scores;
drop policy if exists "post own score"         on public.arcade_scores;
drop policy if exists "update own score"       on public.arcade_scores;
drop policy if exists "delete own score"       on public.arcade_scores;

create policy "anyone can read scores" on public.arcade_scores for select to anon, authenticated using (true);
create policy "post own score"   on public.arcade_scores for insert to authenticated with check (auth.uid() = user_id);
create policy "update own score" on public.arcade_scores for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "delete own score" on public.arcade_scores for delete to authenticated using (auth.uid() = user_id);

-- Keep the extra stats tiny.
alter table public.arcade_scores drop constraint if exists arcade_scores_data_size;
alter table public.arcade_scores add constraint arcade_scores_data_size check (pg_column_size(data) < 4096);

grant select on public.arcade_scores to anon, authenticated;
grant insert, update, delete on public.arcade_scores to authenticated;
