-- AR Boss Raids + Night Mode Hunts (with Friendly Ghost Buddies).
-- Idempotent. Rewards are PLAY sparks via credit_wallet_play. Does not change any existing function.

-- =====================================================================
-- 1) BOSS RAIDS
-- =====================================================================
CREATE TABLE IF NOT EXISTS boss_raids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  boss_type text NOT NULL CHECK (boss_type IN ('smog_king', 'static_titan', 'gloom_golem')),
  place_name text NOT NULL DEFAULT 'a secret spot',
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  max_hp integer NOT NULL,
  hp integer NOT NULL,
  loot integer NOT NULL DEFAULT 600,
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'defeated', 'expired')),
  mvp_user uuid,
  mvp_name text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL DEFAULT now() + interval '60 minutes',
  defeated_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_boss_raids_live ON boss_raids(status, ends_at);
ALTER TABLE boss_raids ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read raids" ON boss_raids;
CREATE POLICY "read raids" ON boss_raids FOR SELECT TO authenticated USING (created_at > now() - interval '2 days');

-- One aggregate row per player per raid (not per tap).
CREATE TABLE IF NOT EXISTS boss_raid_hits (
  raid_id uuid NOT NULL REFERENCES boss_raids(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  username text,
  damage integer NOT NULL DEFAULT 0,
  taps integer NOT NULL DEFAULT 0,
  bucket_at timestamptz NOT NULL DEFAULT now(),  -- token-bucket clock for the 1 hit/sec limit
  reward integer NOT NULL DEFAULT 0,
  is_mvp boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (raid_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_boss_raid_hits_dmg ON boss_raid_hits(raid_id, damage DESC);
ALTER TABLE boss_raid_hits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read raid hits" ON boss_raid_hits;
CREATE POLICY "read raid hits" ON boss_raid_hits FOR SELECT TO authenticated USING (true);

CREATE TABLE IF NOT EXISTS player_titles (
  user_id uuid NOT NULL,
  title text NOT NULL,
  times integer NOT NULL DEFAULT 1,
  last_ref text,
  last_earned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, title)
);
ALTER TABLE player_titles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read titles" ON player_titles;
CREATE POLICY "read titles" ON player_titles FOR SELECT TO authenticated USING (true);

-- Admin: spawn a raid for 60 minutes.
CREATE OR REPLACE FUNCTION spawn_boss_raid(p_boss text, p_lat double precision, p_lng double precision, p_place text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_hp integer;
BEGIN
  IF auth.uid() IS NULL OR lower(COALESCE(auth.jwt() ->> 'email', '')) <> 'odrich217@gmail.com' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 85 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'Invalid location.'; END IF;
  v_hp := CASE p_boss WHEN 'smog_king' THEN 3000 WHEN 'static_titan' THEN 3500 WHEN 'gloom_golem' THEN 4000 ELSE NULL END;
  IF v_hp IS NULL THEN RAISE EXCEPTION 'Unknown boss.'; END IF;
  INSERT INTO boss_raids (boss_type, place_name, lat, lng, max_hp, hp, loot, created_by)
  VALUES (p_boss, COALESCE(NULLIF(left(btrim(COALESCE(p_place, '')), 60), ''), 'a secret spot'), p_lat, p_lng, v_hp, v_hp, 600, auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END; $$;
REVOKE EXECUTE ON FUNCTION spawn_boss_raid FROM anon, public;
GRANT EXECUTE ON FUNCTION spawn_boss_raid TO authenticated;

-- Admin: end a raid early (no loot).
CREATE OR REPLACE FUNCTION end_boss_raid(p_raid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF lower(COALESCE(auth.jwt() ->> 'email', '')) <> 'odrich217@gmail.com' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE boss_raids SET status = 'expired', ends_at = LEAST(ends_at, now()) WHERE id = p_raid AND status = 'live';
END; $$;
REVOKE EXECUTE ON FUNCTION end_boss_raid FROM anon, public;
GRANT EXECUTE ON FUNCTION end_boss_raid TO authenticated;

-- Player: deal damage. Taps are batched (1-10 per call). Server enforces:
--   within 80 m of the boss, GPS accuracy <= 80 m, 1 hit/sec (token bucket, max 10 banked),
--   max 300 hits per player per raid. When HP reaches 0 the raid ends and loot is paid atomically.
-- p_buddy_level is the player's best AR buddy level (stored on-device), clamped 1..20:
--   10 base damage per hit, +2 per 5 buddy levels (max 18).
CREATE OR REPLACE FUNCTION hit_boss(p_raid uuid, p_lat double precision, p_lng double precision, p_acc double precision, p_taps integer,
  p_buddy_level integer DEFAULT 1, p_player_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_raid record; v_hit record;
  v_bucket timestamptz; v_tokens integer; v_allowed integer; v_per integer; v_dmg integer;
  v_name text; v_total bigint; v_row record; v_reward integer; v_my_reward integer := 0;
  v_mvp record; v_my_damage integer; v_my_taps integer;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in to join the raid.'; END IF;
  IF p_taps IS NULL OR p_taps < 1 OR p_taps > 10 THEN RAISE EXCEPTION 'Send 1-10 taps at a time.'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 85 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'Invalid location.'; END IF;
  IF p_acc IS NULL OR p_acc > 80 THEN RAISE EXCEPTION 'GPS signal too weak. Step outside and try again.'; END IF;

  SELECT * INTO v_raid FROM boss_raids WHERE id = p_raid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Raid not found.'; END IF;
  IF v_raid.status = 'live' AND v_raid.ends_at <= now() THEN
    UPDATE boss_raids SET status = 'expired' WHERE id = p_raid;
    RAISE EXCEPTION 'The boss got away. This raid has ended.';
  END IF;
  IF v_raid.status <> 'live' THEN RAISE EXCEPTION 'This raid is over.'; END IF;
  IF geo_distance_m(v_raid.lat, v_raid.lng, p_lat, p_lng) > 80 THEN RAISE EXCEPTION 'Get within 80 m of the boss to attack.'; END IF;

  SELECT * INTO v_hit FROM boss_raid_hits WHERE raid_id = p_raid AND user_id = v_user FOR UPDATE;
  -- Token bucket: one hit per second of real time, up to 10 banked. New players start with 3.
  v_bucket := COALESCE(v_hit.bucket_at, now() - interval '3 seconds');
  v_bucket := GREATEST(v_bucket, now() - interval '10 seconds');
  v_tokens := floor(extract(epoch FROM now() - v_bucket))::int;
  v_allowed := LEAST(p_taps, v_tokens, 300 - COALESCE(v_hit.taps, 0));
  IF COALESCE(v_hit.taps, 0) >= 300 THEN RAISE EXCEPTION 'You hit the 300-hit limit for this raid. Cheer on your crew!'; END IF;

  v_per := 10 + 2 * (LEAST(GREATEST(COALESCE(p_buddy_level, 1), 1), 20) / 5);
  v_dmg := LEAST(GREATEST(v_allowed, 0) * v_per, v_raid.hp);

  SELECT left(COALESCE(NULLIF(p.username, ''), NULLIF(u.raw_user_meta_data ->> 'username', ''), 'Player'), 30) INTO v_name
  FROM auth.users u LEFT JOIN profiles p ON p.id = u.id WHERE u.id = v_user;

  INSERT INTO boss_raid_hits AS h (raid_id, user_id, username, damage, taps, bucket_at, updated_at)
  VALUES (p_raid, v_user, v_name, v_dmg, GREATEST(v_allowed, 0), v_bucket + make_interval(secs => GREATEST(v_allowed, 0)), now())
  ON CONFLICT (raid_id, user_id) DO UPDATE SET
    damage = h.damage + EXCLUDED.damage, taps = h.taps + EXCLUDED.taps,
    bucket_at = EXCLUDED.bucket_at, username = EXCLUDED.username, updated_at = now()
  RETURNING damage, taps INTO v_my_damage, v_my_taps;

  IF v_dmg > 0 THEN UPDATE boss_raids SET hp = hp - v_dmg WHERE id = p_raid RETURNING * INTO v_raid; END IF;

  -- Finish atomically inside the same transaction (raid row is locked).
  IF v_raid.hp <= 0 THEN
    UPDATE boss_raids SET status = 'defeated', hp = 0, defeated_at = now() WHERE id = p_raid;
    SELECT COALESCE(sum(damage), 0) INTO v_total FROM boss_raid_hits WHERE raid_id = p_raid AND damage > 0;
    FOR v_row IN SELECT user_id, damage FROM boss_raid_hits WHERE raid_id = p_raid AND damage > 0 LOOP
      v_reward := GREATEST(10, floor(v_raid.loot::numeric * v_row.damage / GREATEST(v_total, 1))::int);
      UPDATE boss_raid_hits SET reward = v_reward WHERE raid_id = p_raid AND user_id = v_row.user_id;
      PERFORM credit_wallet_play(v_row.user_id, v_reward, 'boss_raid_loot', p_raid::text, CASE WHEN v_row.user_id = v_user THEN p_player_id END);
      IF v_row.user_id = v_user THEN v_my_reward := v_reward; END IF;
    END LOOP;
    SELECT user_id, username INTO v_mvp FROM boss_raid_hits WHERE raid_id = p_raid ORDER BY damage DESC, updated_at ASC LIMIT 1;
    UPDATE boss_raid_hits SET is_mvp = true WHERE raid_id = p_raid AND user_id = v_mvp.user_id;
    UPDATE boss_raids SET mvp_user = v_mvp.user_id, mvp_name = v_mvp.username WHERE id = p_raid;
    INSERT INTO player_titles AS t (user_id, title, last_ref) VALUES (v_mvp.user_id, 'Raid MVP', p_raid::text)
      ON CONFLICT (user_id, title) DO UPDATE SET times = t.times + 1, last_ref = EXCLUDED.last_ref, last_earned_at = now();
    RETURN jsonb_build_object('status', 'defeated', 'hp', 0, 'max_hp', v_raid.max_hp, 'dealt', v_dmg, 'taps_used', GREATEST(v_allowed, 0),
      'my_damage', v_my_damage, 'my_taps', v_my_taps, 'reward', v_my_reward, 'mvp_name', v_mvp.username, 'is_mvp', v_mvp.user_id = v_user);
  END IF;

  RETURN jsonb_build_object('status', 'live', 'hp', v_raid.hp, 'max_hp', v_raid.max_hp, 'dealt', v_dmg, 'taps_used', GREATEST(v_allowed, 0),
    'my_damage', v_my_damage, 'my_taps', v_my_taps, 'per_hit', v_per);
END; $$;
REVOKE EXECUTE ON FUNCTION hit_boss FROM anon, public;
GRANT EXECUTE ON FUNCTION hit_boss TO authenticated;

-- Realtime (optional; the client also polls every 3 s).
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE boss_raids;
EXCEPTION WHEN others THEN NULL; END $$;

-- =====================================================================
-- 2) NIGHT MODE HUNTS
-- =====================================================================
-- Gems are deterministic: every 0.005° "night cell" holds 2 gems per night. Gem key =
--   '<night YYYY-MM-DD>:<ci>:<cj>:<k>'  with ci = floor(lat/0.005), cj = floor(lng/0.005), k in {0,1}.
-- Position: h = md5(ci || ':' || cj || ':' || night || ':' || k);
--   lat = (ci + hex(h[1..8]) / 0xffffffff) * 0.005,  lng = (cj + hex(h[9..16]) / 0xffffffff) * 0.005.
-- The night date is America/New_York local time minus 6 h (so 9 pm-5 am is one night).
-- src/lib/nightHunt.ts implements the same function in TS.
CREATE TABLE IF NOT EXISTS night_gem_claims (
  user_id uuid NOT NULL,
  gem_key text NOT NULL,
  night date NOT NULL,
  lat double precision, lng double precision,
  reward integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, gem_key)
);
CREATE INDEX IF NOT EXISTS idx_night_gem_claims_night ON night_gem_claims(user_id, night);
ALTER TABLE night_gem_claims ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own night claims" ON night_gem_claims;
CREATE POLICY "own night claims" ON night_gem_claims FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION night_gem_pos(p_ci integer, p_cj integer, p_night date, p_k integer)
RETURNS TABLE (lat double precision, lng double precision) LANGUAGE sql IMMUTABLE AS $$
  WITH h AS (SELECT md5(p_ci::text || ':' || p_cj::text || ':' || to_char(p_night, 'YYYY-MM-DD') || ':' || p_k::text) AS s)
  SELECT (p_ci + (('x' || lpad(substr(s, 1, 8), 16, '0'))::bit(64)::bigint)::double precision / 4294967295.0) * 0.005,
         (p_cj + (('x' || lpad(substr(s, 9, 8), 16, '0'))::bit(64)::bigint)::double precision / 4294967295.0) * 0.005
  FROM h;
$$;

CREATE OR REPLACE FUNCTION collect_night_gem(p_gem_key text, p_lat double precision, p_lng double precision, p_acc double precision, p_player_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_local timestamp := now() AT TIME ZONE 'America/New_York';
  v_hour integer := extract(hour FROM v_local)::int;
  v_night date := (v_local - interval '6 hours')::date;
  v_m text[]; v_gnight date; v_ci integer; v_cj integer; v_k integer;
  v_pos record; v_count integer; v_last record; v_speed double precision;
  v_member boolean; v_reward integer; v_inserted integer;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in to hunt night gems.'; END IF;
  IF v_hour >= 5 AND v_hour < 21 THEN RAISE EXCEPTION 'Night hunts run from 9 pm to 5 am Eastern.'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 85 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'Invalid location.'; END IF;
  IF p_acc IS NULL OR p_acc > 60 THEN RAISE EXCEPTION 'GPS signal too weak. Step outside and try again.'; END IF;

  v_m := regexp_match(COALESCE(p_gem_key, ''), '^(\d{4}-\d{2}-\d{2}):(-?\d{1,6}):(-?\d{1,6}):([01])$');
  IF v_m IS NULL THEN RAISE EXCEPTION 'Unknown gem.'; END IF;
  v_gnight := v_m[1]::date; v_ci := v_m[2]::int; v_cj := v_m[3]::int; v_k := v_m[4]::int;
  IF v_gnight <> v_night THEN RAISE EXCEPTION 'That gem faded with the night.'; END IF;

  SELECT * INTO v_pos FROM night_gem_pos(v_ci, v_cj, v_night, v_k);
  IF geo_distance_m(v_pos.lat, v_pos.lng, p_lat, p_lng) > 40 THEN RAISE EXCEPTION 'Walk closer. Night gems open within 40 m.'; END IF;

  SELECT count(*) INTO v_count FROM night_gem_claims WHERE user_id = v_user AND night = v_night;
  IF v_count >= 15 THEN RAISE EXCEPTION 'You found all 15 night gems for tonight. Come back tomorrow night!'; END IF;

  SELECT lat, lng, created_at INTO v_last FROM night_gem_claims WHERE user_id = v_user ORDER BY created_at DESC LIMIT 1;
  IF FOUND AND v_last.lat IS NOT NULL THEN
    v_speed := geo_distance_m(v_last.lat, v_last.lng, p_lat, p_lng) / GREATEST(extract(epoch FROM now() - v_last.created_at), 1);
    IF v_speed > 55 THEN RAISE EXCEPTION 'Movement looks too fast. Gem blocked.'; END IF;
  END IF;

  SELECT EXISTS (SELECT 1 FROM subscriptions WHERE user_id = v_user AND status = 'active'
    AND (current_period_end IS NULL OR current_period_end > now())) INTO v_member;
  v_reward := CASE WHEN v_member THEN 25 ELSE 15 END;

  INSERT INTO night_gem_claims (user_id, gem_key, night, lat, lng, reward)
  VALUES (v_user, p_gem_key, v_night, p_lat, p_lng, v_reward) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN RAISE EXCEPTION 'You already collected this gem tonight.'; END IF;

  PERFORM credit_wallet_play(v_user, v_reward, 'night_gem', p_gem_key, p_player_id);
  RETURN jsonb_build_object('reward', v_reward, 'count', v_count + 1, 'max', 15, 'member', v_member);
END; $$;
REVOKE EXECUTE ON FUNCTION collect_night_gem FROM anon, public;
GRANT EXECUTE ON FUNCTION collect_night_gem TO authenticated;
