-- Egg Hatching + AI Riddle Hunts
--
-- EGGS
--   hatch_eggs          one row per egg (stored -> incubating -> hatched). Hatched rows are the Hatchery collection.
--   egg_checkin_rolls   one egg roll per check_in (so a missed roll can't be re-rolled).
--   egg_walk_credits    distance from walks banked by bank_walk(); filled by an AFTER UPDATE trigger on walk_sessions
--                       that only fires inside SECURITY DEFINER code (bank_walk), never for a client's own UPDATE,
--                       so a hand-edited walk_sessions row can't hatch eggs. bank_walk itself is unchanged.
--   buddy_looks         which hatched variant a player wears on each AR buddy (validated ownership).
--   RPCs: claim_daily_egg, grant_egg_after_checkin, start_incubation, hatch_egg, set_buddy_look, hatchery_state.
--
-- RIDDLE HUNTS
--   riddle_hunts        written by /api/riddle with the service role. RLS on with NO client policies, so the
--                       target place/lat/lng/hints never reach the browser except through the RPCs below.
--   RPCs: riddle_hunts_today, reveal_riddle_hint, check_riddle_warmth, solve_riddle, abandon_riddle.
--
-- Idempotent. Does not touch check_in, bank_walk or credit_* behavior.

-- ---------- shared ----------
CREATE OR REPLACE FUNCTION hatch_et_day_start() RETURNS timestamptz
LANGUAGE sql STABLE AS $$
  SELECT date_trunc('day', now() AT TIME ZONE 'America/New_York') AT TIME ZONE 'America/New_York';
$$;

-- ================= EGGS =================
CREATE TABLE IF NOT EXISTS hatch_eggs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tier text NOT NULL CHECK (tier IN ('common', 'rare', 'legendary')),
  km integer NOT NULL CHECK (km IN (2, 5, 10)),
  condition text CHECK (condition IN ('night', 'rain')),
  source text NOT NULL CHECK (source IN ('daily', 'checkin')),
  source_ref text,
  status text NOT NULL DEFAULT 'stored' CHECK (status IN ('stored', 'incubating', 'hatched')),
  found_at timestamptz NOT NULL DEFAULT now(),
  incubate_started_at timestamptz,
  hatched_at timestamptz,
  creature text,
  color text,
  aura text,
  shiny boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_hatch_eggs_user_status ON hatch_eggs(user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hatch_eggs_source ON hatch_eggs(user_id, source, source_ref) WHERE source_ref IS NOT NULL;
ALTER TABLE hatch_eggs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "hatch_eggs_own_read" ON hatch_eggs;
CREATE POLICY "hatch_eggs_own_read" ON hatch_eggs FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS egg_checkin_rolls (
  check_in_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  hit boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE egg_checkin_rolls ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS egg_walk_credits (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  distance_m integer NOT NULL DEFAULT 0,
  banked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_egg_walk_credits_user ON egg_walk_credits(user_id, banked_at);
ALTER TABLE egg_walk_credits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "egg_walk_credits_own_read" ON egg_walk_credits;
CREATE POLICY "egg_walk_credits_own_read" ON egg_walk_credits FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- Records a walk only when bank_walk (SECURITY DEFINER, runs as the function owner) completes it.
-- A client's direct UPDATE runs as role "authenticated" and is ignored. Never raises.
CREATE OR REPLACE FUNCTION egg_track_banked_walk() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
     AND current_user NOT IN ('authenticated', 'anon') THEN
    BEGIN
      INSERT INTO egg_walk_credits (session_id, user_id, distance_m)
      VALUES (NEW.id, NEW.user_id, LEAST(GREATEST(COALESCE(NEW.distance_m, 0), 0), 25000))
      ON CONFLICT (session_id) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_egg_track_banked_walk ON walk_sessions;
CREATE TRIGGER trg_egg_track_banked_walk AFTER UPDATE OF status ON walk_sessions
  FOR EACH ROW EXECUTE FUNCTION egg_track_banked_walk();

CREATE TABLE IF NOT EXISTS buddy_looks (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  buddy text NOT NULL CHECK (buddy IN ('ozone', 'volt', 'ember', 'nova')),
  egg_id uuid NOT NULL REFERENCES hatch_eggs(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, buddy)
);
ALTER TABLE buddy_looks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "buddy_looks_own_read" ON buddy_looks;
CREATE POLICY "buddy_looks_own_read" ON buddy_looks FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- Internal: mint an egg (random tier by source). Raises when the bag is full.
CREATE OR REPLACE FUNCTION hatch_new_egg(p_user uuid, p_source text, p_ref text)
RETURNS hatch_eggs LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_r double precision := random(); v_tier text; v_km int; v_cond text; v_row hatch_eggs;
BEGIN
  IF (SELECT count(*) FROM hatch_eggs WHERE user_id = p_user AND status = 'stored') >= 9 THEN
    RAISE EXCEPTION 'Your egg bag is full (9). Incubate or hatch some first.';
  END IF;
  IF p_source = 'daily' THEN
    v_tier := CASE WHEN v_r < 0.70 THEN 'common' WHEN v_r < 0.95 THEN 'rare' ELSE 'legendary' END;
  ELSE
    v_tier := CASE WHEN v_r < 0.60 THEN 'common' WHEN v_r < 0.90 THEN 'rare' ELSE 'legendary' END;
  END IF;
  v_km := CASE v_tier WHEN 'common' THEN 2 WHEN 'rare' THEN 5 ELSE 10 END;
  IF v_tier = 'legendary' THEN
    v_r := random();
    v_cond := CASE WHEN v_r < 0.45 THEN 'night' WHEN v_r < 0.70 THEN 'rain' ELSE NULL END;
  END IF;
  INSERT INTO hatch_eggs (user_id, tier, km, condition, source, source_ref)
  VALUES (p_user, v_tier, v_km, v_cond, p_source, p_ref) RETURNING * INTO v_row;
  RETURN v_row;
END; $$;
REVOKE EXECUTE ON FUNCTION hatch_new_egg(uuid, text, text) FROM anon, authenticated, public;

CREATE OR REPLACE FUNCTION hatch_egg_json(e hatch_eggs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', e.id, 'tier', e.tier, 'km', e.km, 'condition', e.condition, 'source', e.source, 'status', e.status,
    'found_at', e.found_at, 'incubate_started_at', e.incubate_started_at, 'hatched_at', e.hatched_at,
    'creature', e.creature, 'color', e.color, 'aura', e.aura, 'shiny', e.shiny,
    'walked_m', CASE WHEN e.status = 'incubating' THEN
      (SELECT COALESCE(sum(c.distance_m), 0) FROM egg_walk_credits c WHERE c.user_id = e.user_id AND c.banked_at >= e.incubate_started_at)
      ELSE NULL END);
$$;
REVOKE EXECUTE ON FUNCTION hatch_egg_json(hatch_eggs) FROM anon, authenticated, public;

CREATE OR REPLACE FUNCTION claim_daily_egg() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_day text; v_egg hatch_eggs;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  v_day := to_char(now() AT TIME ZONE 'America/New_York', 'YYYY-MM-DD');
  IF EXISTS (SELECT 1 FROM hatch_eggs WHERE user_id = v_user AND source = 'daily' AND source_ref = v_day) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'already');
  END IF;
  BEGIN
    v_egg := hatch_new_egg(v_user, 'daily', v_day);
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'already');
  END;
  RETURN jsonb_build_object('claimed', true, 'egg', hatch_egg_json(v_egg));
END; $$;

-- Called by the client right after a successful check_in. Looks up the caller's latest check_in
-- (must be < 2 minutes old), rolls once per check_in, max 3 check-in eggs per ET day.
CREATE OR REPLACE FUNCTION grant_egg_after_checkin(p_player_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_ci record; v_today int; v_hit boolean; v_rc int; v_egg hatch_eggs;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  SELECT id, created_at INTO v_ci FROM check_ins WHERE user_id = v_user ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND OR v_ci.created_at < now() - interval '2 minutes' THEN
    RETURN jsonb_build_object('egg', NULL, 'reason', 'no_recent_checkin');
  END IF;
  IF EXISTS (SELECT 1 FROM egg_checkin_rolls WHERE check_in_id = v_ci.id) THEN
    RETURN jsonb_build_object('egg', NULL, 'reason', 'already_rolled');
  END IF;
  SELECT count(*) INTO v_today FROM hatch_eggs WHERE user_id = v_user AND source = 'checkin' AND found_at >= hatch_et_day_start();
  IF v_today >= 3 THEN
    RETURN jsonb_build_object('egg', NULL, 'reason', 'daily_cap');
  END IF;
  IF (SELECT count(*) FROM hatch_eggs WHERE user_id = v_user AND status = 'stored') >= 9 THEN
    RETURN jsonb_build_object('egg', NULL, 'reason', 'bag_full');
  END IF;
  v_hit := random() < 0.35;
  INSERT INTO egg_checkin_rolls (check_in_id, user_id, hit) VALUES (v_ci.id, v_user, v_hit) ON CONFLICT (check_in_id) DO NOTHING;
  GET DIAGNOSTICS v_rc = ROW_COUNT;
  IF v_rc = 0 THEN RETURN jsonb_build_object('egg', NULL, 'reason', 'already_rolled'); END IF;
  IF NOT v_hit THEN RETURN jsonb_build_object('egg', NULL, 'reason', 'no_egg', 'today', v_today); END IF;
  v_egg := hatch_new_egg(v_user, 'checkin', v_ci.id::text);
  RETURN jsonb_build_object('egg', hatch_egg_json(v_egg), 'today', v_today + 1);
END; $$;

CREATE OR REPLACE FUNCTION start_incubation(p_egg uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_e hatch_eggs;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('hatch:' || v_user::text));
  SELECT * INTO v_e FROM hatch_eggs WHERE id = p_egg AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Egg not found.'; END IF;
  IF v_e.status <> 'stored' THEN RAISE EXCEPTION 'That egg is already incubating.'; END IF;
  IF (SELECT count(*) FROM hatch_eggs WHERE user_id = v_user AND status = 'incubating') >= 3 THEN
    RAISE EXCEPTION 'All 3 incubators are busy. Hatch one first.';
  END IF;
  UPDATE hatch_eggs SET status = 'incubating', incubate_started_at = now() WHERE id = p_egg RETURNING * INTO v_e;
  RETURN hatch_egg_json(v_e);
END; $$;

-- p_weather is what the client's weather fetch saw. The server can't verify it, so it only changes
-- the cosmetic aura of rain eggs (a rain egg hatched in the rain gets the Rain aura).
CREATE OR REPLACE FUNCTION hatch_egg(p_egg uuid, p_weather text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_e hatch_eggs; v_walked int; v_hour int; v_r double precision;
  v_creature text; v_color text; v_aura text; v_shiny boolean;
  v_buddies text[] := ARRAY['ozone', 'volt', 'ember', 'nova'];
  v_colors text[] := ARRAY['aqua', 'rose', 'lime', 'gold', 'shadow'];
  v_auras text[] := ARRAY['spark', 'frost', 'flame'];
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  SELECT * INTO v_e FROM hatch_eggs WHERE id = p_egg AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Egg not found.'; END IF;
  IF v_e.status = 'hatched' THEN RAISE EXCEPTION 'This egg already hatched.'; END IF;
  IF v_e.status <> 'incubating' THEN RAISE EXCEPTION 'Put this egg in an incubator first.'; END IF;
  SELECT COALESCE(sum(distance_m), 0) INTO v_walked FROM egg_walk_credits WHERE user_id = v_user AND banked_at >= v_e.incubate_started_at;
  IF v_walked < v_e.km * 1000 THEN
    RAISE EXCEPTION 'Walk % more km to hatch this egg.', to_char((v_e.km * 1000 - v_walked) / 1000.0, 'FM990.00');
  END IF;
  v_hour := EXTRACT(HOUR FROM now() AT TIME ZONE 'America/New_York')::int;
  IF v_e.condition = 'night' AND NOT (v_hour >= 21 OR v_hour < 5) THEN
    RAISE EXCEPTION 'This moon egg only hatches at night (9pm-5am ET).';
  END IF;

  v_r := random();
  IF v_r < (CASE v_e.tier WHEN 'common' THEN 0.10 WHEN 'rare' THEN 0.25 ELSE 0.50 END) THEN
    v_creature := CASE WHEN random() < 0.5 THEN 'zephy' ELSE 'lumo' END;
  ELSE
    v_creature := v_buddies[1 + floor(random() * 4)::int];
  END IF;
  IF v_e.tier = 'common' AND random() < 0.35 THEN v_color := 'classic';
  ELSE v_color := v_colors[1 + floor(random() * 5)::int]; END IF;
  IF random() < (CASE v_e.tier WHEN 'common' THEN 0.20 WHEN 'rare' THEN 0.50 ELSE 1.0 END) THEN
    v_aura := v_auras[1 + floor(random() * 3)::int];
  END IF;
  IF v_e.condition = 'night' THEN v_aura := 'night'; END IF;
  IF v_e.condition = 'rain' AND lower(COALESCE(p_weather, '')) IN ('rain', 'storm') THEN v_aura := 'rain'; END IF;
  v_shiny := random() < CASE v_e.tier WHEN 'common' THEN 0.03 WHEN 'rare' THEN 0.08 ELSE 0.20 END;

  UPDATE hatch_eggs SET status = 'hatched', hatched_at = now(), creature = v_creature, color = v_color, aura = v_aura, shiny = v_shiny
  WHERE id = p_egg RETURNING * INTO v_e;
  RETURN hatch_egg_json(v_e);
END; $$;

-- Wear a hatched variant on an AR buddy (p_egg NULL = back to the classic look).
CREATE OR REPLACE FUNCTION set_buddy_look(p_buddy text, p_egg uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_e hatch_eggs;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  IF p_buddy NOT IN ('ozone', 'volt', 'ember', 'nova') THEN RAISE EXCEPTION 'Unknown buddy.'; END IF;
  IF p_egg IS NULL THEN
    DELETE FROM buddy_looks WHERE user_id = v_user AND buddy = p_buddy;
    RETURN jsonb_build_object('buddy', p_buddy, 'egg', NULL);
  END IF;
  SELECT * INTO v_e FROM hatch_eggs WHERE id = p_egg AND user_id = v_user AND status = 'hatched';
  IF NOT FOUND OR v_e.creature <> p_buddy THEN RAISE EXCEPTION 'You have not hatched that look for this buddy.'; END IF;
  INSERT INTO buddy_looks (user_id, buddy, egg_id) VALUES (v_user, p_buddy, p_egg)
  ON CONFLICT (user_id, buddy) DO UPDATE SET egg_id = EXCLUDED.egg_id, updated_at = now();
  RETURN jsonb_build_object('buddy', p_buddy, 'egg', hatch_egg_json(v_e));
END; $$;

CREATE OR REPLACE FUNCTION hatchery_state() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_day text; v_hour int;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  v_day := to_char(now() AT TIME ZONE 'America/New_York', 'YYYY-MM-DD');
  v_hour := EXTRACT(HOUR FROM now() AT TIME ZONE 'America/New_York')::int;
  RETURN jsonb_build_object(
    'eggs', COALESCE((SELECT jsonb_agg(hatch_egg_json(e) ORDER BY e.status, e.found_at) FROM hatch_eggs e WHERE e.user_id = v_user AND e.status <> 'hatched'), '[]'::jsonb),
    'collection', COALESCE((SELECT jsonb_agg(hatch_egg_json(e) ORDER BY e.hatched_at DESC) FROM hatch_eggs e WHERE e.user_id = v_user AND e.status = 'hatched'), '[]'::jsonb),
    'looks', COALESCE((SELECT jsonb_object_agg(l.buddy, hatch_egg_json(e)) FROM buddy_looks l JOIN hatch_eggs e ON e.id = l.egg_id WHERE l.user_id = v_user), '{}'::jsonb),
    'daily_claimed', EXISTS (SELECT 1 FROM hatch_eggs WHERE user_id = v_user AND source = 'daily' AND source_ref = v_day),
    'checkin_eggs_today', (SELECT count(*) FROM hatch_eggs WHERE user_id = v_user AND source = 'checkin' AND found_at >= hatch_et_day_start()),
    'night_now', (v_hour >= 21 OR v_hour < 5),
    'max_incubating', 3, 'max_stored', 9, 'checkin_cap', 3);
END; $$;

-- ================= RIDDLE HUNTS =================
CREATE TABLE IF NOT EXISTS riddle_hunts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '6 hours',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'solved', 'abandoned', 'expired')),
  riddle text NOT NULL,
  hints text[] NOT NULL DEFAULT '{}',
  hints_used integer NOT NULL DEFAULT 0,
  target_name text NOT NULL,
  target_kind text,
  target_lat double precision NOT NULL,
  target_lng double precision NOT NULL,
  origin_lat double precision,
  origin_lng double precision,
  hint_radius_m integer NOT NULL DEFAULT 800,
  ai boolean NOT NULL DEFAULT false,
  last_check_at timestamptz,
  last_check_lat double precision,
  last_check_lng double precision,
  last_check_dist double precision,
  check_count integer NOT NULL DEFAULT 0,
  solved_at timestamptz,
  reward integer
);
CREATE INDEX IF NOT EXISTS idx_riddle_hunts_user_time ON riddle_hunts(user_id, created_at DESC);
ALTER TABLE riddle_hunts ENABLE ROW LEVEL SECURITY;  -- no client policies on purpose: answers stay server-side

-- Max 3 hunts per ET day per user, enforced in the DB too (the API checks first).
CREATE OR REPLACE FUNCTION riddle_hunt_daily_cap() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('riddle:' || NEW.user_id::text));
  IF (SELECT count(*) FROM riddle_hunts WHERE user_id = NEW.user_id AND created_at >= hatch_et_day_start()) >= 3 THEN
    RAISE EXCEPTION 'riddle_daily_cap: 3 riddle hunts per day. New riddles at midnight ET.';
  END IF;
  IF EXISTS (SELECT 1 FROM riddle_hunts WHERE user_id = NEW.user_id AND status = 'active' AND expires_at > now()) THEN
    RAISE EXCEPTION 'riddle_active: finish or skip your current riddle first.';
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_riddle_hunt_daily_cap ON riddle_hunts;
CREATE TRIGGER trg_riddle_hunt_daily_cap BEFORE INSERT ON riddle_hunts FOR EACH ROW EXECUTE FUNCTION riddle_hunt_daily_cap();

CREATE OR REPLACE FUNCTION riddle_reward_now(p_hints int) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT GREATEST(40 - 10 * COALESCE(p_hints, 0), 10); $$;

-- Safe client view of a hunt: never the target lat/lng; place name only after the hunt ends.
CREATE OR REPLACE FUNCTION riddle_hunt_json(h riddle_hunts) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', h.id, 'status', h.status, 'riddle', h.riddle,
    'hints', to_jsonb(COALESCE(h.hints[1:h.hints_used], '{}'::text[])),
    'hints_used', h.hints_used, 'max_hints', LEAST(COALESCE(array_length(h.hints, 1), 0), 3),
    'hint_radius_m', h.hint_radius_m, 'created_at', h.created_at, 'expires_at', h.expires_at,
    'reward_now', riddle_reward_now(h.hints_used), 'reward', h.reward,
    'place', CASE WHEN h.status <> 'active' THEN h.target_name ELSE NULL END,
    'kind', CASE WHEN h.status <> 'active' THEN h.target_kind ELSE NULL END);
$$;
REVOKE EXECUTE ON FUNCTION riddle_hunt_json(riddle_hunts) FROM anon, authenticated, public;

CREATE OR REPLACE FUNCTION riddle_hunts_today() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  UPDATE riddle_hunts SET status = 'expired' WHERE user_id = v_user AND status = 'active' AND expires_at <= now();
  RETURN jsonb_build_object(
    'used', (SELECT count(*) FROM riddle_hunts WHERE user_id = v_user AND created_at >= hatch_et_day_start()),
    'max', 3,
    'active', (SELECT riddle_hunt_json(h) FROM riddle_hunts h WHERE h.user_id = v_user AND h.status = 'active' ORDER BY h.created_at DESC LIMIT 1),
    'history', COALESCE((SELECT jsonb_agg(riddle_hunt_json(h) ORDER BY h.created_at DESC) FROM riddle_hunts h
      WHERE h.user_id = v_user AND h.status <> 'active' AND h.created_at >= now() - interval '7 days'), '[]'::jsonb));
END; $$;

CREATE OR REPLACE FUNCTION reveal_riddle_hint(p_hunt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_h riddle_hunts;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  SELECT * INTO v_h FROM riddle_hunts WHERE id = p_hunt AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Riddle not found.'; END IF;
  IF v_h.status <> 'active' OR v_h.expires_at <= now() THEN RAISE EXCEPTION 'This riddle hunt is over.'; END IF;
  IF v_h.hints_used >= LEAST(COALESCE(array_length(v_h.hints, 1), 0), 3) THEN RAISE EXCEPTION 'No more hints. You got this!'; END IF;
  UPDATE riddle_hunts SET hints_used = hints_used + 1 WHERE id = p_hunt RETURNING * INTO v_h;
  RETURN riddle_hunt_json(v_h);
END; $$;

-- Warmer / colder compass. Never returns the distance or direction. One check per 8 seconds.
CREATE OR REPLACE FUNCTION check_riddle_warmth(p_hunt uuid, p_lat double precision, p_lng double precision, p_acc double precision DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_h riddle_hunts; v_d double precision; v_secs double precision; v_signal text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'Bad location.'; END IF;
  SELECT * INTO v_h FROM riddle_hunts WHERE id = p_hunt AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Riddle not found.'; END IF;
  IF v_h.status <> 'active' OR v_h.expires_at <= now() THEN RAISE EXCEPTION 'This riddle hunt is over.'; END IF;
  IF v_h.last_check_at IS NOT NULL AND v_h.last_check_at > now() - interval '8 seconds' THEN
    RETURN jsonb_build_object('signal', 'wait', 'retry_in', ceil(8 - EXTRACT(EPOCH FROM now() - v_h.last_check_at)));
  END IF;
  IF p_acc IS NOT NULL AND p_acc > 150 THEN
    RETURN jsonb_build_object('signal', 'weak');
  END IF;
  IF v_h.last_check_at IS NOT NULL AND v_h.last_check_at > now() - interval '10 minutes' THEN
    v_secs := GREATEST(EXTRACT(EPOCH FROM now() - v_h.last_check_at), 1);
    IF geo_distance_m(v_h.last_check_lat, v_h.last_check_lng, p_lat, p_lng) / v_secs > 45 THEN
      UPDATE riddle_hunts SET last_check_at = now() WHERE id = p_hunt;
      RETURN jsonb_build_object('signal', 'glitch');
    END IF;
  END IF;
  v_d := geo_distance_m(p_lat, p_lng, v_h.target_lat, v_h.target_lng);
  v_signal := CASE
    WHEN v_d <= 60 THEN 'here'
    WHEN v_h.last_check_dist IS NULL THEN 'start'
    WHEN v_h.last_check_dist - v_d > 15 THEN 'warmer'
    WHEN v_d - v_h.last_check_dist > 15 THEN 'colder'
    ELSE 'same' END;
  IF v_signal IN ('warmer', 'same') AND v_d <= 150 THEN v_signal := 'hot'; END IF;
  UPDATE riddle_hunts SET last_check_at = now(), last_check_lat = p_lat, last_check_lng = p_lng,
    last_check_dist = CASE WHEN v_signal = 'same' THEN COALESCE(last_check_dist, v_d) ELSE v_d END,
    check_count = check_count + 1
  WHERE id = p_hunt;
  RETURN jsonb_build_object('signal', v_signal);
END; $$;

CREATE OR REPLACE FUNCTION solve_riddle(p_hunt uuid, p_lat double precision, p_lng double precision, p_acc double precision, p_player_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_h riddle_hunts; v_d double precision; v_secs double precision; v_reward int;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'Bad location.'; END IF;
  SELECT * INTO v_h FROM riddle_hunts WHERE id = p_hunt AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Riddle not found.'; END IF;
  IF v_h.status = 'solved' THEN RAISE EXCEPTION 'You already opened this chest.'; END IF;
  IF v_h.status <> 'active' OR v_h.expires_at <= now() THEN RAISE EXCEPTION 'This riddle hunt is over.'; END IF;
  IF p_acc IS NULL OR p_acc > 100 THEN
    RAISE EXCEPTION 'GPS is too fuzzy right now. Step into the open and try again.';
  END IF;
  IF v_h.created_at > now() - interval '45 seconds' THEN
    RAISE EXCEPTION 'Too quick! Walk to the spot first.';
  END IF;
  IF v_h.last_check_at IS NOT NULL AND v_h.last_check_at > now() - interval '4 seconds' THEN
    RAISE EXCEPTION 'Hold on a sec, then try again.';
  END IF;
  IF v_h.last_check_at IS NOT NULL AND v_h.last_check_at > now() - interval '10 minutes' THEN
    v_secs := GREATEST(EXTRACT(EPOCH FROM now() - v_h.last_check_at), 1);
    IF geo_distance_m(v_h.last_check_lat, v_h.last_check_lng, p_lat, p_lng) / v_secs > 45 THEN
      RAISE EXCEPTION 'Location jumped too fast. Try again in a moment.';
    END IF;
  END IF;
  v_d := geo_distance_m(p_lat, p_lng, v_h.target_lat, v_h.target_lng);
  UPDATE riddle_hunts SET last_check_at = now(), last_check_lat = p_lat, last_check_lng = p_lng, check_count = check_count + 1 WHERE id = p_hunt;
  IF v_d > 60 THEN
    RETURN jsonb_build_object('solved', false, 'hot', v_d <= 150);
  END IF;
  v_reward := riddle_reward_now(v_h.hints_used);
  UPDATE riddle_hunts SET status = 'solved', solved_at = now(), reward = v_reward WHERE id = p_hunt RETURNING * INTO v_h;
  PERFORM credit_wallet_play(v_user, v_reward, 'riddle_hunt', p_hunt::text, p_player_id);
  RETURN jsonb_build_object('solved', true, 'reward', v_reward, 'hunt', riddle_hunt_json(v_h));
END; $$;

CREATE OR REPLACE FUNCTION abandon_riddle(p_hunt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_h riddle_hunts;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  UPDATE riddle_hunts SET status = 'abandoned' WHERE id = p_hunt AND user_id = v_user AND status = 'active' RETURNING * INTO v_h;
  IF NOT FOUND THEN RAISE EXCEPTION 'Riddle not found.'; END IF;
  RETURN riddle_hunt_json(v_h);
END; $$;

-- ---------- grants ----------
REVOKE EXECUTE ON FUNCTION claim_daily_egg() FROM anon, public;
REVOKE EXECUTE ON FUNCTION grant_egg_after_checkin(text) FROM anon, public;
REVOKE EXECUTE ON FUNCTION start_incubation(uuid) FROM anon, public;
REVOKE EXECUTE ON FUNCTION hatch_egg(uuid, text) FROM anon, public;
REVOKE EXECUTE ON FUNCTION set_buddy_look(text, uuid) FROM anon, public;
REVOKE EXECUTE ON FUNCTION hatchery_state() FROM anon, public;
REVOKE EXECUTE ON FUNCTION riddle_hunts_today() FROM anon, public;
REVOKE EXECUTE ON FUNCTION reveal_riddle_hint(uuid) FROM anon, public;
REVOKE EXECUTE ON FUNCTION check_riddle_warmth(uuid, double precision, double precision, double precision) FROM anon, public;
REVOKE EXECUTE ON FUNCTION solve_riddle(uuid, double precision, double precision, double precision, text) FROM anon, public;
REVOKE EXECUTE ON FUNCTION abandon_riddle(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION claim_daily_egg() TO authenticated;
GRANT EXECUTE ON FUNCTION grant_egg_after_checkin(text) TO authenticated;
GRANT EXECUTE ON FUNCTION start_incubation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION hatch_egg(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION set_buddy_look(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION hatchery_state() TO authenticated;
GRANT EXECUTE ON FUNCTION riddle_hunts_today() TO authenticated;
GRANT EXECUTE ON FUNCTION reveal_riddle_hint(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION check_riddle_warmth(uuid, double precision, double precision, double precision) TO authenticated;
GRANT EXECUTE ON FUNCTION solve_riddle(uuid, double precision, double precision, double precision, text) TO authenticated;
GRANT EXECUTE ON FUNCTION abandon_riddle(uuid) TO authenticated;
