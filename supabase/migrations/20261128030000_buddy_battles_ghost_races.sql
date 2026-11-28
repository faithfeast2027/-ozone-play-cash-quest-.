/*
# Buddy Battles + Friendly Ghost Buddies (ghost races)

## Buddy Battles
- buddy_battles: async turn-based battles between friends / crew mates. Each side brings a buddy
  snapshot (character + level + worn gear). Stats are derived server-side from level + gear
  (sanitize_battle_buddy), so the client can only send ids, never stats.
- Optional wager 0..100 sparks: escrowed from the challenger on create and from the opponent on
  accept (credit_wallet_play with a negative delta). Winner gets the pot as play sparks; draws,
  declines, cancels and expiries refund. Pending challenges expire after 48 h.
- Moves are submitted per turn (submit_battle_move) into battle_moves, which no client can read,
  so nobody sees the other side's move before both are locked in. When both moves are in, the turn
  is resolved deterministically in SQL (battle_hit / battle_next_charge) and logged to battle_turns.
  Rules: Strike beats Charge (1.5x, interrupts), Guard beats Strike (blocks + 0.5x counter),
  Charge beats Guard (+2 charge instead of +1), Signature needs >= 1 charge and hits for
  (1.4 + 0.6 * charge)x, halved by Guard. KO or turn 30 ends the battle (higher HP % wins).
- claim_battle_timeout: if the other side has not moved for 24 h on a turn you already moved, you win.

## Friendly Ghost Buddies (internal name: ghost runs)
- ghost_runs: recorded GPS routes, delta-encoded integer jsonb [[dlat*1e6, dlng*1e6, dt_s], ...]
  (first element absolute). Saved through save_ghost_run, which re-measures the route from the
  points and rejects anything faster than 3.4 m/s average (duration >= distance / 3.4) or with
  segments over 6 m/s. Readable by the owner, friends and crew mates.
- ghost_races: start_ghost_race stamps a server start time; finish_ghost_race takes the racer's
  own recorded track, measures the time it took to cover the ghost's distance (>= 300 m), checks
  plausibility (avg <= 3.4 m/s, track no longer than real elapsed time since start, segments <= 6 m/s)
  and pays 30 play sparks for a win: once per ghost per racer, max 3 paid wins per 24 h.
  The ghost owner can read races on their ghosts (in-app "beat your ghost" feed + push via api/game-notify).
*/

-- ---------------------------------------------------------------- helpers
create or replace function public.are_game_friends(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select a is not null and b is not null and a <> b and (
    exists (select 1 from public.friendships f where (f.user_id = a and f.friend_id = b) or (f.user_id = b and f.friend_id = a))
    or exists (select 1 from public.crew_members m1 join public.crew_members m2 on m1.crew_id = m2.crew_id where m1.user_id = a and m2.user_id = b)
  );
$$;
revoke execute on function public.are_game_friends(uuid, uuid) from anon, public;
grant execute on function public.are_game_friends(uuid, uuid) to authenticated;

/** Clamp a buddy snapshot and derive its battle stats from level + gear. */
create or replace function public.sanitize_battle_buddy(p_buddy text, p_level int, p_gear text[])
returns jsonb language plpgsql immutable as $$
declare
  v_buddy text := case when p_buddy in ('ozone','volt','ember','nova') then p_buddy else 'ozone' end;
  v_level int := least(greatest(coalesce(p_level, 1), 1), 20);
  v_shop text[] := array['hat_cap','hat_party','hat_cowboy','hat_top','hat_halo','face_shades','face_specs','face_star','glow_ozone','glow_fire','glow_ice','glow_royal'];
  v_vault text[] := array['hat_gold_crown','face_ruby_goggles','glow_ruby','hat_diamond_tiara','glow_diamond','glow_rainbow'];
  v_gear text[] := array[]::text[];
  v_slots text[] := array[]::text[];
  v_power int := 0;
  g text; s text;
begin
  foreach g in array coalesce(p_gear, array[]::text[]) loop
    if g = any(v_shop) or g = any(v_vault) then
      s := split_part(g, '_', 1);
      if not (s = any(v_slots)) then
        v_slots := v_slots || s; v_gear := v_gear || g;
        v_power := v_power + case when g = any(v_vault) then 2 else 1 end;
      end if;
    end if;
  end loop;
  return jsonb_build_object(
    'buddy', v_buddy, 'level', v_level, 'gear', to_jsonb(v_gear), 'power', v_power,
    'hp', 80 + v_level * 4 + v_power * 3,
    'atk', 10 + v_level + v_power,
    'def', 4 + v_level / 2 + v_power
  );
end $$;

create or replace function public.battle_hit(m text, other text, charge int, d int)
returns int language sql immutable as $$
  select (case m
    when 'strike' then case other when 'guard' then 0 when 'charge' then floor(d * 1.5) else d end
    when 'guard' then case other when 'strike' then floor(d * 0.5) else 0 end
    when 'signature' then floor(d * (1.4 + 0.6 * least(greatest(charge, 0), 3)) * case when other = 'guard' then 0.5 else 1 end)
    else 0 end)::int;
$$;

create or replace function public.battle_next_charge(m text, other text, charge int)
returns int language sql immutable as $$
  select case m
    when 'charge' then case other when 'strike' then charge when 'guard' then least(3, charge + 2) else least(3, charge + 1) end
    when 'signature' then 0
    else charge end;
$$;

-- ---------------------------------------------------------------- battle tables
create table if not exists public.buddy_battles (
  id uuid primary key default gen_random_uuid(),
  challenger uuid not null references auth.users(id) on delete cascade,
  opponent uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','active','done','declined','cancelled','expired')),
  wager int not null default 0 check (wager between 0 and 100),
  c_player_id text,
  o_player_id text,
  c_buddy jsonb not null,
  o_buddy jsonb,
  c_max int not null,
  o_max int,
  c_hp int not null,
  o_hp int,
  c_charge int not null default 0,
  o_charge int not null default 0,
  turn int not null default 1,
  c_ready boolean not null default false,
  o_ready boolean not null default false,
  winner uuid,
  result text,
  turn_started_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz,
  check (challenger <> opponent)
);
create index if not exists idx_buddy_battles_challenger on public.buddy_battles (challenger, status);
create index if not exists idx_buddy_battles_opponent on public.buddy_battles (opponent, status);
alter table public.buddy_battles enable row level security;
drop policy if exists buddy_battles_select_players on public.buddy_battles;
create policy buddy_battles_select_players on public.buddy_battles for select to authenticated
  using (auth.uid() = challenger or auth.uid() = opponent);

create table if not exists public.battle_turns (
  battle_id uuid not null references public.buddy_battles(id) on delete cascade,
  turn int not null,
  c_move text not null,
  o_move text not null,
  c_dmg int not null,
  o_dmg int not null,
  c_hp int not null,
  o_hp int not null,
  c_charge int not null,
  o_charge int not null,
  created_at timestamptz not null default now(),
  primary key (battle_id, turn)
);
alter table public.battle_turns enable row level security;
drop policy if exists battle_turns_select_players on public.battle_turns;
create policy battle_turns_select_players on public.battle_turns for select to authenticated
  using (exists (select 1 from public.buddy_battles b where b.id = battle_id and (b.challenger = auth.uid() or b.opponent = auth.uid())));

-- hidden moves: RLS on, no policies, only the SECURITY DEFINER functions read/write it
create table if not exists public.battle_moves (
  battle_id uuid not null references public.buddy_battles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  turn int not null,
  move text not null check (move in ('strike','charge','guard','signature')),
  created_at timestamptz not null default now(),
  primary key (battle_id, user_id, turn)
);
alter table public.battle_moves enable row level security;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'buddy_battles') then
    alter publication supabase_realtime add table public.buddy_battles;
  end if;
end $$;

-- ---------------------------------------------------------------- battle internals
create or replace function public.battle_refund_all(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.buddy_battles;
begin
  select * into b from public.buddy_battles where id = p_id;
  if b.wager <= 0 then return; end if;
  perform credit_wallet_play(b.challenger, b.wager, 'battle_refund', 'battle:' || b.id, b.c_player_id);
  if b.status in ('active','done') and b.o_buddy is not null then
    perform credit_wallet_play(b.opponent, b.wager, 'battle_refund', 'battle:' || b.id, b.o_player_id);
  end if;
end $$;

/** Ends an active battle. p_winner null = draw (both refunded). */
create or replace function public.battle_finish(p_id uuid, p_winner uuid, p_result text)
returns void language plpgsql security definer set search_path = public as $$
declare b public.buddy_battles;
begin
  select * into b from public.buddy_battles where id = p_id for update;
  if b.status <> 'active' then return; end if;
  update public.buddy_battles set status = 'done', winner = p_winner, result = p_result, ended_at = now(), updated_at = now() where id = p_id;
  if b.wager > 0 then
    if p_winner is null then
      perform credit_wallet_play(b.challenger, b.wager, 'battle_refund', 'battle:' || b.id, b.c_player_id);
      perform credit_wallet_play(b.opponent, b.wager, 'battle_refund', 'battle:' || b.id, b.o_player_id);
    else
      perform credit_wallet_play(p_winner, b.wager * 2, 'battle_win', 'battle:' || b.id,
        case when p_winner = b.challenger then b.c_player_id else b.o_player_id end);
    end if;
  end if;
end $$;
revoke execute on function public.battle_refund_all(uuid) from anon, authenticated, public;
revoke execute on function public.battle_finish(uuid, uuid, text) from anon, authenticated, public;

-- ---------------------------------------------------------------- battle RPCs
create or replace function public.create_buddy_battle(p_opponent uuid, p_wager int, p_buddy text, p_level int, p_gear text[], p_player_id text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_b jsonb; v_w uuid; v_bal int; v_id uuid;
  v_wager int := coalesce(p_wager, 0);
begin
  if v_me is null then raise exception 'Sign in to battle'; end if;
  if p_opponent is null or p_opponent = v_me then raise exception 'Pick a friend to battle'; end if;
  if not are_game_friends(v_me, p_opponent) then raise exception 'You can only challenge friends or crew mates'; end if;
  if v_wager < 0 or v_wager > 100 then raise exception 'Wager must be 0 to 100 sparks'; end if;
  if (select count(*) from public.buddy_battles where challenger = v_me and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'Daily battle limit reached (20). Rest up and come back tomorrow!';
  end if;
  if (select count(*) from public.buddy_battles where status in ('pending','active')
      and ((challenger = v_me and opponent = p_opponent) or (challenger = p_opponent and opponent = v_me))) >= 3 then
    raise exception 'You already have 3 open battles with this friend';
  end if;
  v_b := sanitize_battle_buddy(p_buddy, p_level, p_gear);
  if v_wager > 0 then
    v_w := pick_wallet(v_me, p_player_id);
    select sparks into v_bal from public.wallet where id = v_w for update;
    if coalesce(v_bal, 0) < v_wager then raise exception 'Not enough sparks for that wager'; end if;
  end if;
  insert into public.buddy_battles (challenger, opponent, wager, c_player_id, c_buddy, c_max, c_hp)
  values (v_me, p_opponent, v_wager, p_player_id, v_b, (v_b->>'hp')::int, (v_b->>'hp')::int)
  returning id into v_id;
  if v_wager > 0 then perform credit_wallet_play(v_me, -v_wager, 'battle_wager', 'battle:' || v_id, p_player_id); end if;
  return v_id;
end $$;

create or replace function public.respond_buddy_battle(p_battle uuid, p_accept boolean, p_buddy text default null, p_level int default 1, p_gear text[] default null, p_player_id text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  b public.buddy_battles; v_b jsonb; v_w uuid; v_bal int;
begin
  select * into b from public.buddy_battles where id = p_battle for update;
  if b.id is null or b.opponent <> v_me then raise exception 'Battle not found'; end if;
  if b.status <> 'pending' then return b.status; end if;
  if b.created_at < now() - interval '48 hours' then
    perform battle_refund_all(b.id);
    update public.buddy_battles set status = 'expired', ended_at = now(), updated_at = now() where id = b.id;
    return 'expired';
  end if;
  if not coalesce(p_accept, false) then
    perform battle_refund_all(b.id);
    update public.buddy_battles set status = 'declined', ended_at = now(), updated_at = now() where id = b.id;
    return 'declined';
  end if;
  if b.wager > 0 then
    v_w := pick_wallet(v_me, p_player_id);
    select sparks into v_bal from public.wallet where id = v_w for update;
    if coalesce(v_bal, 0) < b.wager then raise exception 'You need % sparks to match this wager', b.wager; end if;
    perform credit_wallet_play(v_me, -b.wager, 'battle_wager', 'battle:' || b.id, p_player_id);
  end if;
  v_b := sanitize_battle_buddy(p_buddy, p_level, p_gear);
  update public.buddy_battles set status = 'active', o_player_id = p_player_id, o_buddy = v_b,
    o_max = (v_b->>'hp')::int, o_hp = (v_b->>'hp')::int, turn_started_at = now(), updated_at = now()
  where id = b.id;
  return 'active';
end $$;

create or replace function public.cancel_buddy_battle(p_battle uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.buddy_battles;
begin
  select * into b from public.buddy_battles where id = p_battle for update;
  if b.id is null or b.challenger <> auth.uid() then raise exception 'Battle not found'; end if;
  if b.status <> 'pending' then raise exception 'Only a pending challenge can be cancelled'; end if;
  perform battle_refund_all(b.id);
  update public.buddy_battles set status = 'cancelled', ended_at = now(), updated_at = now() where id = b.id;
end $$;

create or replace function public.forfeit_buddy_battle(p_battle uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); b public.buddy_battles;
begin
  select * into b from public.buddy_battles where id = p_battle for update;
  if b.id is null or v_me not in (b.challenger, b.opponent) then raise exception 'Battle not found'; end if;
  if b.status <> 'active' then raise exception 'This battle is not active'; end if;
  perform battle_finish(b.id, case when v_me = b.challenger then b.opponent else b.challenger end, 'forfeit');
end $$;

create or replace function public.submit_battle_move(p_battle uuid, p_move text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  b public.buddy_battles;
  v_is_c boolean;
  v_cm text; v_om text; v_ce text; v_oe text;
  v_cd int; v_od int; v_cdmg int; v_odmg int;
  v_chp int; v_ohp int; v_cch int; v_och int;
  v_cs numeric; v_os numeric; v_winner uuid; v_done boolean := false;
begin
  if p_move not in ('strike','charge','guard','signature') then raise exception 'Unknown move'; end if;
  select * into b from public.buddy_battles where id = p_battle for update;
  if b.id is null or v_me not in (b.challenger, b.opponent) then raise exception 'Battle not found'; end if;
  if b.status <> 'active' then raise exception 'This battle is over'; end if;
  v_is_c := v_me = b.challenger;
  if (v_is_c and b.c_ready) or (not v_is_c and b.o_ready) then raise exception 'Move already locked in. Waiting on your friend.'; end if;
  insert into public.battle_moves (battle_id, user_id, turn, move) values (b.id, v_me, b.turn, p_move) on conflict do nothing;
  if v_is_c then b.c_ready := true; else b.o_ready := true; end if;

  if not (b.c_ready and b.o_ready) then
    update public.buddy_battles set c_ready = b.c_ready, o_ready = b.o_ready, updated_at = now() where id = b.id;
    return jsonb_build_object('resolved', false, 'turn', b.turn);
  end if;

  -- both moves in: resolve deterministically
  select move into v_cm from public.battle_moves where battle_id = b.id and user_id = b.challenger and turn = b.turn;
  select move into v_om from public.battle_moves where battle_id = b.id and user_id = b.opponent and turn = b.turn;
  v_ce := case when v_cm = 'signature' and b.c_charge < 1 then 'strike' else v_cm end;
  v_oe := case when v_om = 'signature' and b.o_charge < 1 then 'strike' else v_om end;
  v_cd := greatest(4, 6 + (b.c_buddy->>'atk')::int - (b.o_buddy->>'def')::int);
  v_od := greatest(4, 6 + (b.o_buddy->>'atk')::int - (b.c_buddy->>'def')::int);
  v_cdmg := battle_hit(v_ce, v_oe, b.c_charge, v_cd);
  v_odmg := battle_hit(v_oe, v_ce, b.o_charge, v_od);
  v_cch := battle_next_charge(v_ce, v_oe, b.c_charge);
  v_och := battle_next_charge(v_oe, v_ce, b.o_charge);
  v_chp := b.c_hp - v_odmg;
  v_ohp := b.o_hp - v_cdmg;
  insert into public.battle_turns (battle_id, turn, c_move, o_move, c_dmg, o_dmg, c_hp, o_hp, c_charge, o_charge)
  values (b.id, b.turn, v_ce, v_oe, v_cdmg, v_odmg, greatest(v_chp, 0), greatest(v_ohp, 0), v_cch, v_och);
  update public.buddy_battles set c_hp = greatest(v_chp, 0), o_hp = greatest(v_ohp, 0), c_charge = v_cch, o_charge = v_och,
    turn = b.turn + 1, c_ready = false, o_ready = false, turn_started_at = now(), updated_at = now()
  where id = b.id;

  if v_chp <= 0 or v_ohp <= 0 or b.turn >= 30 then
    v_done := true;
    v_cs := greatest(v_chp, 0)::numeric / b.c_max;
    v_os := greatest(v_ohp, 0)::numeric / b.o_max;
    v_winner := case when v_cs > v_os then b.challenger when v_os > v_cs then b.opponent else null end;
    perform battle_finish(b.id, v_winner, case when v_chp <= 0 or v_ohp <= 0 then 'ko' else 'time' end);
  end if;
  return jsonb_build_object('resolved', true, 'turn', b.turn, 'done', v_done, 'winner', v_winner);
end $$;

create or replace function public.claim_battle_timeout(p_battle uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); b public.buddy_battles; v_mine boolean; v_theirs boolean;
begin
  select * into b from public.buddy_battles where id = p_battle for update;
  if b.id is null or v_me not in (b.challenger, b.opponent) then raise exception 'Battle not found'; end if;
  if b.status <> 'active' then raise exception 'This battle is not active'; end if;
  v_mine := case when v_me = b.challenger then b.c_ready else b.o_ready end;
  v_theirs := case when v_me = b.challenger then b.o_ready else b.c_ready end;
  if not v_mine or v_theirs then raise exception 'Lock in your move first'; end if;
  if b.turn_started_at > now() - interval '24 hours' then raise exception 'Your friend still has time to move (24 h per turn)'; end if;
  perform battle_finish(b.id, v_me, 'timeout');
end $$;

/** Badge count: challenges waiting for me + active battles where it's my move. */
create or replace function public.my_battle_badge()
returns int language sql stable security definer set search_path = public as $$
  select (
    (select count(*) from public.buddy_battles where opponent = auth.uid() and status = 'pending' and created_at > now() - interval '48 hours')
    + (select count(*) from public.buddy_battles where status = 'active'
        and ((challenger = auth.uid() and not c_ready) or (opponent = auth.uid() and not o_ready)))
  )::int;
$$;

revoke execute on function public.create_buddy_battle(uuid, int, text, int, text[], text) from anon, public;
revoke execute on function public.respond_buddy_battle(uuid, boolean, text, int, text[], text) from anon, public;
revoke execute on function public.cancel_buddy_battle(uuid) from anon, public;
revoke execute on function public.forfeit_buddy_battle(uuid) from anon, public;
revoke execute on function public.submit_battle_move(uuid, text) from anon, public;
revoke execute on function public.claim_battle_timeout(uuid) from anon, public;
revoke execute on function public.my_battle_badge() from anon, public;
grant execute on function public.create_buddy_battle(uuid, int, text, int, text[], text) to authenticated;
grant execute on function public.respond_buddy_battle(uuid, boolean, text, int, text[], text) to authenticated;
grant execute on function public.cancel_buddy_battle(uuid) to authenticated;
grant execute on function public.forfeit_buddy_battle(uuid) to authenticated;
grant execute on function public.submit_battle_move(uuid, text) to authenticated;
grant execute on function public.claim_battle_timeout(uuid) to authenticated;
grant execute on function public.my_battle_badge() to authenticated;

-- ================================================================ Friendly Ghost Buddies
create table if not exists public.ghost_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  username text,
  buddy text not null default 'ozone',
  distance_m int not null,
  duration_s int not null,
  points jsonb not null,
  point_count int not null,
  start_lat double precision not null,
  start_lng double precision not null,
  source text not null default 'walk',
  created_at timestamptz not null default now()
);
create index if not exists idx_ghost_runs_user on public.ghost_runs (user_id, created_at desc);
alter table public.ghost_runs enable row level security;
drop policy if exists ghost_runs_select_friends on public.ghost_runs;
create policy ghost_runs_select_friends on public.ghost_runs for select to authenticated
  using (user_id = auth.uid() or public.are_game_friends(auth.uid(), user_id));
drop policy if exists ghost_runs_delete_own on public.ghost_runs;
create policy ghost_runs_delete_own on public.ghost_runs for delete to authenticated using (user_id = auth.uid());

create table if not exists public.ghost_races (
  id uuid primary key default gen_random_uuid(),
  ghost_id uuid references public.ghost_runs(id) on delete set null,
  racer uuid not null references auth.users(id) on delete cascade,
  racer_name text,
  ghost_owner uuid not null references auth.users(id) on delete cascade,
  ghost_time_s int not null,
  distance_m int not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  racer_time_s numeric,
  won boolean,
  reward int not null default 0
);
create index if not exists idx_ghost_races_racer on public.ghost_races (racer, started_at desc);
create index if not exists idx_ghost_races_owner on public.ghost_races (ghost_owner, finished_at desc);
alter table public.ghost_races enable row level security;
drop policy if exists ghost_races_select_involved on public.ghost_races;
create policy ghost_races_select_involved on public.ghost_races for select to authenticated
  using (racer = auth.uid() or ghost_owner = auth.uid());

/**
 * Measure a delta-encoded track. Returns distance, duration, point count, start, fastest segment,
 * and (when p_target > 0) the interpolated time at which the track first reached p_target metres.
 */
create or replace function public.ghost_track_stats(p_points jsonb, p_target double precision default 0,
  out o_dist double precision, out o_dur int, out o_n int, out o_lat double precision, out o_lng double precision,
  out o_maxseg double precision, out o_t_at_target double precision)
language plpgsql immutable set search_path = public as $$
declare
  e jsonb; la bigint := 0; lg bigint := 0; t int := 0; dt int;
  pla double precision; pln double precision; pt int; d double precision; cla double precision; cln double precision;
begin
  o_dist := 0; o_dur := 0; o_n := 0; o_maxseg := 0; o_t_at_target := null;
  if p_points is null or jsonb_typeof(p_points) <> 'array' then raise exception 'Bad route data'; end if;
  if jsonb_array_length(p_points) > 3000 then raise exception 'Route too long'; end if;
  for e in select value from jsonb_array_elements(p_points) loop
    if jsonb_typeof(e) <> 'array' or jsonb_array_length(e) <> 3 then raise exception 'Bad route point'; end if;
    dt := (e->>2)::int;
    if o_n > 0 and dt < 0 then raise exception 'Bad route timing'; end if;
    la := la + (e->>0)::bigint; lg := lg + (e->>1)::bigint; t := t + dt;
    cla := la / 1e6; cln := lg / 1e6;
    if cla < -90 or cla > 90 or cln < -180 or cln > 180 then raise exception 'Bad route point'; end if;
    o_n := o_n + 1;
    if o_n = 1 then
      o_lat := cla; o_lng := cln; t := 0;
    else
      d := geo_distance_m(pla, pln, cla, cln);
      if t > pt then o_maxseg := greatest(o_maxseg, d / (t - pt)); elsif d > 5 then o_maxseg := 999; end if;
      if p_target > 0 and o_t_at_target is null and o_dist + d >= p_target then
        o_t_at_target := pt + (t - pt) * case when d > 0 then (p_target - o_dist) / d else 1 end;
      end if;
      o_dist := o_dist + d;
    end if;
    pla := cla; pln := cln; pt := t;
  end loop;
  o_dur := t;
end $$;

create or replace function public.save_ghost_run(p_points jsonb, p_buddy text default 'ozone', p_source text default 'walk')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); s record; v_id uuid; v_name text;
begin
  if v_me is null then raise exception 'Sign in to save a Friendly Ghost'; end if;
  select * into s from ghost_track_stats(p_points, 0);
  if s.o_n < 5 or s.o_dist < 300 then raise exception 'Walk at least 300 m to save a Friendly Ghost'; end if;
  if s.o_dur <= 0 or s.o_dur < s.o_dist / 3.4 then raise exception 'That route is faster than walking or jogging pace, so it can''t be saved'; end if;
  if s.o_maxseg > 6 then raise exception 'GPS jumped too far on that route, so it can''t be saved'; end if;
  if s.o_dur > 4 * 3600 then raise exception 'Routes can be at most 4 hours'; end if;
  if (select count(*) from public.ghost_runs where user_id = v_me and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'You saved 10 Friendly Ghosts today. Come back tomorrow!';
  end if;
  select left(username, 30) into v_name from public.profiles where id = v_me;
  insert into public.ghost_runs (user_id, username, buddy, distance_m, duration_s, points, point_count, start_lat, start_lng, source)
  values (v_me, v_name, case when p_buddy in ('ozone','volt','ember','nova') then p_buddy else 'ozone' end,
    floor(s.o_dist)::int, s.o_dur, p_points, s.o_n, s.o_lat, s.o_lng,
    case when p_source in ('walk','walkwithme','race') then p_source else 'walk' end)
  returning id into v_id;
  -- keep each player's newest 40 ghosts
  delete from public.ghost_runs where user_id = v_me and id in (
    select id from public.ghost_runs where user_id = v_me order by created_at desc offset 40);
  return v_id;
end $$;

create or replace function public.start_ghost_race(p_ghost uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid(); g public.ghost_runs; v_id uuid; v_name text;
begin
  if v_me is null then raise exception 'Sign in to race'; end if;
  select * into g from public.ghost_runs where id = p_ghost;
  if g.id is null or not (g.user_id = v_me or are_game_friends(v_me, g.user_id)) then raise exception 'Friendly Ghost not found'; end if;
  if g.distance_m < 300 then raise exception 'That ghost route is shorter than 300 m'; end if;
  if (select count(*) from public.ghost_races where racer = v_me and started_at > now() - interval '24 hours') >= 30 then
    raise exception 'That''s a lot of racing today! Try again tomorrow.';
  end if;
  select left(username, 30) into v_name from public.profiles where id = v_me;
  insert into public.ghost_races (ghost_id, racer, racer_name, ghost_owner, ghost_time_s, distance_m)
  values (g.id, v_me, v_name, g.user_id, g.duration_s, g.distance_m) returning id into v_id;
  return v_id;
end $$;

create or replace function public.finish_ghost_race(p_race uuid, p_points jsonb, p_player_id text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid(); r public.ghost_races; s record;
  v_elapsed double precision; v_time double precision; v_won boolean := false; v_reward int := 0; v_reason text := null;
begin
  select * into r from public.ghost_races where id = p_race for update;
  if r.id is null or r.racer <> v_me then raise exception 'Race not found'; end if;
  if r.finished_at is not null then raise exception 'This race is already finished'; end if;
  v_elapsed := extract(epoch from now() - r.started_at);
  if v_elapsed > 4 * 3600 then raise exception 'This race timed out'; end if;
  select * into s from ghost_track_stats(p_points, r.distance_m);
  v_time := s.o_t_at_target;
  if v_time is null then
    v_reason := 'short';
  elsif s.o_dur > v_elapsed + 15 then
    v_reason := 'clock';            -- track claims more time than really passed since the race started
  elsif v_time < r.distance_m / 3.4 or s.o_dur < s.o_dist / 3.4 then
    v_reason := 'speed';            -- faster than walking / jogging pace
  elsif s.o_maxseg > 6 then
    v_reason := 'gps';
  else
    v_won := v_time < r.ghost_time_s;
  end if;
  if v_won and r.ghost_id is not null
     and not exists (select 1 from public.ghost_races where racer = v_me and ghost_id = r.ghost_id and reward > 0)
     and (select count(*) from public.ghost_races where racer = v_me and reward > 0 and finished_at > now() - interval '24 hours') < 3 then
    v_reward := 30;
    perform credit_wallet_play(v_me, v_reward, 'ghost_race_win', 'ghost:' || r.ghost_id, p_player_id);
  end if;
  update public.ghost_races set finished_at = now(), racer_time_s = round(coalesce(v_time, s.o_dur)::numeric, 1), won = v_won, reward = v_reward
  where id = r.id;
  return jsonb_build_object('won', v_won, 'reward', v_reward, 'reason', v_reason,
    'racer_time', round(coalesce(v_time, s.o_dur)::numeric, 1), 'ghost_time', r.ghost_time_s,
    'distance', r.distance_m, 'covered', floor(s.o_dist));
end $$;

revoke execute on function public.ghost_track_stats(jsonb, double precision) from anon, public;
revoke execute on function public.save_ghost_run(jsonb, text, text) from anon, public;
revoke execute on function public.start_ghost_race(uuid) from anon, public;
revoke execute on function public.finish_ghost_race(uuid, jsonb, text) from anon, public;
grant execute on function public.save_ghost_run(jsonb, text, text) to authenticated;
grant execute on function public.start_ghost_race(uuid) to authenticated;
grant execute on function public.finish_ghost_race(uuid, jsonb, text) to authenticated;
