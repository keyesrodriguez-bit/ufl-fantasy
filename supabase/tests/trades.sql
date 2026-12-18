-- 015: member trade offers, trade block, commissioner veto, commish_trade still works.
-- Runs on the full schema (scripts/sql-full.mjs).
create schema t;
create function t.eq(actual anycompatible, expected anycompatible, label text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: expected %, got %', label, expected, actual; end if;
end $$;
create function t.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'no error';
exception when others then return sqlerrm;
end $$;

-- Supabase grants these by default; plain Postgres doesn't (RLS still applies).
grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;

do $$
declare
  v_commish uuid := gen_random_uuid(); v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_c uuid := gen_random_uuid();
  v_league uuid := gen_random_uuid(); ta uuid; tb uuid; tc uuid;
  qb1 int; qb2 int; rb1 int; rb2 int; wr1 int; wr2 int; te1 int;
  o1 int; o2 int; o3 int; o4 int; v_err text; n1 int; n2 int; n3 int;
begin
  insert into auth.users (id, email) values (v_commish, 'c@trade.test'), (v_a, 'a@trade.test'), (v_b, 'b@trade.test'), (v_c, 'x@trade.test');
  insert into leagues (id, name, season, commissioner_id, invite_code, max_teams, settings, scoring)
  values (v_league, 'Trade Test', 2096, v_commish, 'TRADE96', 4, default_settings(), default_scoring());
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, v_a, 'Alpha', 1) returning id into ta;
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, v_b, 'Bravo', 2) returning id into tb;
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, v_c, 'Charlie', 3) returning id into tc;
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, null, 'Delta', 4);
  select id into qb1 from players where position = 'QB' order by id limit 1;
  select id into qb2 from players where position = 'QB' order by id offset 1 limit 1;
  select id into rb1 from players where position = 'RB' order by id limit 1;
  select id into rb2 from players where position = 'RB' order by id offset 1 limit 1;
  select id into wr1 from players where position = 'WR' order by id limit 1;
  select id into wr2 from players where position = 'WR' order by id offset 1 limit 1;
  select id into te1 from players where position = 'TE' order by id limit 1;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values
    (v_league, ta, qb1, 'draft'), (v_league, ta, rb1, 'draft'), (v_league, ta, wr1, 'draft'),
    (v_league, tb, qb2, 'draft'), (v_league, tb, rb2, 'draft'), (v_league, tb, wr2, 'draft'),
    (v_league, tc, te1, 'draft');
  perform generate_schedule(v_league);
  update leagues set draft_status = 'done' where id = v_league;

  -- Alpha (owner A) offers RB1 for Bravo's WR2.
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  o1 := propose_trade(ta, tb, array[rb1], array[wr2], '  Let''s deal  ');
  perform t.eq((select message from trade_offers where id = o1), 'Let''s deal', 'message trimmed');
  perform t.eq(t.err(format('select propose_trade(%L, %L, array[%s], array[%s], null)', ta, tb, rb1, wr2)), 'You already sent them that offer.', 'duplicate refused');
  perform t.eq(t.err(format('select propose_trade(%L, %L, array[%s], array[]::int[], null)', ta, tb, qb2)), 'You can only offer players on your roster.', 'not my player');
  perform t.eq(t.err(format('select propose_trade(%L, %L, array[]::int[], array[%s], null)', ta, tb, qb2)), 'Your roster: That would give the team 2 QB (max 1).', 'QB limit caught at proposal');
  perform t.eq(t.err(format('select propose_trade(%L, %L, array[%s], array[]::int[], null)', tb, ta, qb2)), 'That''s not your team.', 'can''t propose for another team');
  -- A second offer that also includes RB1 (to Charlie), and one A will cancel.
  o2 := propose_trade(ta, tc, array[rb1], array[te1], null);
  o3 := propose_trade(ta, tc, array[wr1], array[te1], null);
  perform cancel_trade(o3);
  perform t.eq((select status from trade_offers where id = o3), 'cancelled', 'withdrawn');

  -- Trade block: A flags WR1; B can't flag A's player.
  perform set_trade_block(ta, wr1, true);
  perform t.eq((select on_block from roster_spots where fantasy_team_id = ta and player_id = wr1), true, 'on the block');

  -- Visibility: Charlie isn't a party to o1, so he can't see it (RLS); Bravo can.
  perform set_config('request.jwt.claims', json_build_object('sub', v_c)::text, true);
  set local role authenticated;
  select count(*) into n1 from trade_offers where id = o1;
  select count(*) into n2 from trade_offers where id = o2;
  reset role;
  perform t.eq(n1, 0, 'non-party can''t see the offer');
  perform t.eq(n2, 1, 'party sees it');
  perform set_config('request.jwt.claims', json_build_object('sub', v_commish)::text, true);
  set local role authenticated;
  select count(*) into n3 from trade_offers where league_id = v_league;
  reset role;
  perform t.eq(n3, 3, 'commissioner sees all');

  -- Bravo can't cancel Alpha's offer, and Alpha can't accept its own.
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  perform t.eq(t.err(format('select cancel_trade(%s)', o1)), 'Offer not found.', 'only proposer cancels');
  perform t.eq(t.err(format('select set_trade_block(%L, %s, true)', ta, wr1)), 'That''s not your team.', 'block: own team only');
  -- Bravo accepts: players swap, lineups cleared, one trade transaction with the offer id.
  perform respond_trade(o1, true);
  perform t.eq((select status from trade_offers where id = o1), 'accepted', 'accepted');
  perform t.eq((select fantasy_team_id from roster_spots where league_id = v_league and player_id = rb1), tb, 'RB1 to Bravo');
  perform t.eq((select fantasy_team_id from roster_spots where league_id = v_league and player_id = wr2), ta, 'WR2 to Alpha');
  perform t.eq((select acquired_via from roster_spots where league_id = v_league and player_id = rb1), 'trade', 'acquired via trade');
  perform t.eq((select (details->>'offer')::int from transactions where league_id = v_league and type = 'trade'), o1, 'transaction keeps offer id');
  perform t.eq((select details->>'team_a' from transactions where league_id = v_league and type = 'trade'), ta::text, 'team_a = proposer');
  -- o2 included RB1, which just moved: it fails.
  perform t.eq((select status from trade_offers where id = o2), 'failed', 'stale offer failed');
  perform t.eq(t.err(format('select respond_trade(%s, true)', o1)), 'That offer is no longer open (accepted).', 'no double accept');

  -- Rejection and veto.
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  o4 := propose_trade(ta, tb, array[wr1], array[rb1], null);
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  perform respond_trade(o4, false);
  perform t.eq((select status from trade_offers where id = o4), 'rejected', 'rejected');
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  o4 := propose_trade(ta, tb, array[wr1], array[rb1], null);
  perform t.eq(t.err(format('select veto_trade(%s)', o4)), 'Only the commissioner can veto.', 'members can''t veto');
  perform set_config('request.jwt.claims', json_build_object('sub', v_commish)::text, true);
  perform veto_trade(o4);
  perform t.eq((select status from trade_offers where id = o4), 'vetoed', 'vetoed');
  perform t.eq((select fantasy_team_id from roster_spots where league_id = v_league and player_id = wr1), ta, 'veto: nothing moved');

  -- Commissioner tool still works through execute_trade, with no offer id; WR1 leaves the block.
  perform commish_trade(v_league, ta, array[wr1], tc, array[te1]);
  perform t.eq((select fantasy_team_id from roster_spots where league_id = v_league and player_id = wr1), tc, 'commish trade moved WR1');
  perform t.eq((select on_block from roster_spots where league_id = v_league and player_id = wr1), false, 'traded player leaves the block');
  perform t.eq((select count(*) from transactions where league_id = v_league and type = 'trade' and details ? 'offer')::int, 1, 'commish trade has no offer id');
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  perform t.eq(t.err(format('select commish_trade(%L, %L, array[%s], %L, array[]::int[])', v_league, ta, qb1, tb)), 'Only the commissioner can enter trades.', 'commish only');
end $$;

drop schema t cascade;
select 'trades: passed' as result;
