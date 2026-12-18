-- UFL Fantasy — 019: usage stats for the projection model (carries, targets, pass attempts).
-- They come from the same pasted ESPN box score (CAR, TGTS, C/ATT columns), so nothing extra
-- to enter. They don't score points; the model uses them for opportunity share.
-- Run AFTER 018. Safe to re-run. Apply BEFORE deploying the app code that saves them.
alter table public.player_week_stats
  add column if not exists pass_att int not null default 0,
  add column if not exists pass_cmp int not null default 0,
  add column if not exists rush_att int not null default 0,
  add column if not exists targets  int not null default 0;

select 'ok' as "019 applied";
