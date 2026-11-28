-- Nycodizzyyy Radio: walk-to-unlock soundtrack + admin "Listen party" spark drops.
-- Album: "Otouchdown Pending" by Nycodizzyyy (15 tracks, released 2026-10-11), played via real
-- YouTube embeds from the "Nycodizzyyy - Topic" channel so every play counts on YouTube.
--
-- Creates:
--   soundtrack_tracks      catalog (position, video_id, title, seconds) - read-only to players
--   soundtrack_unlocks     per-user high-water mark of unlocked tracks (never goes down)
--   listen_parties         admin-started 30-min parties
--   listen_party_plays     per-user "song started" marker inside a party (anti-cheat timer)
--   listen_party_claims    one claim per user per party
-- RPCs (SECURITY DEFINER, auth.uid() checked):
--   get_soundtrack_progress()                                  -> steps, unlocked, next_at, newly
--   start_listen_party(p_minutes int default 30)               admin only
--   end_listen_party(p_party uuid)                             admin only
--   get_listen_party()                                         active party + my claim state
--   listen_party_song_start(p_party uuid, p_video_id text)     marks when my song started
--   claim_listen_party(p_party uuid, p_video_id text, p_player_id text default null)
--                                                              +20 play sparks, once per party
-- Nothing here changes check_in, bank_walk or credit_* behaviour.

-- ---------------------------------------------------------------- catalog
CREATE TABLE IF NOT EXISTS soundtrack_tracks (
  position int PRIMARY KEY,
  video_id text NOT NULL UNIQUE,
  title text NOT NULL,
  seconds int NOT NULL CHECK (seconds > 0)
);
ALTER TABLE soundtrack_tracks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_soundtrack_tracks" ON soundtrack_tracks;
CREATE POLICY "read_soundtrack_tracks" ON soundtrack_tracks FOR SELECT TO authenticated USING (true);

-- Video ids verified against YouTube oEmbed (author "Nycodizzyyy - Topic") and the album playlist
-- OLAK5uy_m2tPfJ6uv2U_JtBjvNjxIsSclK7uj_0kI on 2026-11-28.
INSERT INTO soundtrack_tracks (position, video_id, title, seconds) VALUES
  (1,  'i9bh_whuQjc', 'Get Up Again',        121),
  (2,  '1FeLy8DWOzk', 'Hustle It',           77),
  (3,  'MplwIKSaOB8', 'Roll',                233),
  (4,  'jSAlf7VI7Wk', 'It Ain''t The Same',  167),
  (5,  'mfOIYkHPZt8', 'Outside',             188),
  (6,  '5YLV4BXJgWw', 'God Bless',           245),
  (7,  'BMXOyyNnAGE', 'Lookin 4 Love',       190),
  (8,  'o3nJSsLYkgw', 'Say What You Saying', 209),
  (9,  'qMPl0n8UlqU', 'Ice Cream Shop',      203),
  (10, 'rpTtCo56ZBE', 'IMMORTAL LIFE',       336),
  (11, '5h3j1X-kA0w', 'MAN OF THE YEAR',     181),
  (12, '7y3RVpGBpcs', 'BIG BAKE',            107),
  (13, 'ww03nl7u7KY', 'World On Fire',       193),
  (14, 'H-zItYm1a8g', 'CENTILLIONAIRE',      214),
  (15, 'uWzSo0h9gPc', 'Name of Jesus',       194)
ON CONFLICT (position) DO UPDATE SET video_id = EXCLUDED.video_id, title = EXCLUDED.title, seconds = EXCLUDED.seconds;

-- ---------------------------------------------------------------- unlocks
CREATE TABLE IF NOT EXISTS soundtrack_unlocks (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  unlocked int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE soundtrack_unlocks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "select_own_soundtrack_unlocks" ON soundtrack_unlocks;
CREATE POLICY "select_own_soundtrack_unlocks" ON soundtrack_unlocks FOR SELECT TO authenticated USING (auth.uid() = user_id);
-- writes only through get_soundtrack_progress()

CREATE OR REPLACE FUNCTION public.get_soundtrack_progress()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); v_steps bigint; v_total int; v_calc int; v_prev int; v_now int;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  SELECT count(*) INTO v_total FROM soundtrack_tracks;
  -- Banked (completed) walks only. Each session is capped at a plausible pace (~12 km/h, 1.35 steps/m)
  -- for its own duration, mirroring bank_walk's speed check.
  SELECT COALESCE(sum(LEAST(GREATEST(steps, 0),
           floor(GREATEST(EXTRACT(EPOCH FROM ended_at - started_at), 0) * 3.4 * 1.35)::bigint)), 0)
    INTO v_steps
    FROM walk_sessions
   WHERE user_id = v_user AND status = 'completed' AND ended_at IS NOT NULL;
  v_calc := LEAST(v_total, 1 + floor(v_steps / 1000.0)::int);
  SELECT unlocked INTO v_prev FROM soundtrack_unlocks WHERE user_id = v_user;
  v_now := GREATEST(COALESCE(v_prev, 1), v_calc);
  INSERT INTO soundtrack_unlocks (user_id, unlocked, updated_at) VALUES (v_user, v_now, now())
    ON CONFLICT (user_id) DO UPDATE SET unlocked = GREATEST(soundtrack_unlocks.unlocked, EXCLUDED.unlocked), updated_at = now();
  RETURN jsonb_build_object(
    'steps', v_steps,
    'unlocked', v_now,
    'total', v_total,
    'newly', GREATEST(v_now - COALESCE(v_prev, v_now), 0),
    'next_at', CASE WHEN v_now >= v_total THEN NULL ELSE v_now * 1000 END
  );
END; $$;
REVOKE EXECUTE ON FUNCTION public.get_soundtrack_progress() FROM anon, public;
GRANT EXECUTE ON FUNCTION public.get_soundtrack_progress() TO authenticated;

-- ---------------------------------------------------------------- listen parties
CREATE TABLE IF NOT EXISTS listen_parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  reward int NOT NULL DEFAULT 20 CHECK (reward BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listen_parties_ends_idx ON listen_parties (ends_at DESC);
ALTER TABLE listen_parties ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_listen_parties" ON listen_parties;
CREATE POLICY "read_listen_parties" ON listen_parties FOR SELECT TO authenticated USING (true);

CREATE TABLE IF NOT EXISTS listen_party_plays (
  party_id uuid NOT NULL REFERENCES listen_parties(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (party_id, user_id)
);
ALTER TABLE listen_party_plays ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "select_own_listen_party_plays" ON listen_party_plays;
CREATE POLICY "select_own_listen_party_plays" ON listen_party_plays FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS listen_party_claims (
  party_id uuid NOT NULL REFERENCES listen_parties(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id text NOT NULL,
  sparks int NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (party_id, user_id)
);
ALTER TABLE listen_party_claims ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "select_own_listen_party_claims" ON listen_party_claims;
CREATE POLICY "select_own_listen_party_claims" ON listen_party_claims FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.soundtrack_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND lower(u.email) = 'odrich217@gmail.com');
$$;
REVOKE EXECUTE ON FUNCTION public.soundtrack_is_admin() FROM anon, public;
GRANT EXECUTE ON FUNCTION public.soundtrack_is_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.start_listen_party(p_minutes int DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_p listen_parties%ROWTYPE; v_min int := LEAST(GREATEST(COALESCE(p_minutes, 30), 5), 120);
BEGIN
  IF auth.uid() IS NULL OR NOT soundtrack_is_admin() THEN RAISE EXCEPTION 'Admins only.'; END IF;
  SELECT * INTO v_p FROM listen_parties WHERE ends_at > now() ORDER BY started_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('id', v_p.id, 'started_at', v_p.started_at, 'ends_at', v_p.ends_at, 'reward', v_p.reward, 'already', true);
  END IF;
  INSERT INTO listen_parties (started_by, ends_at) VALUES (auth.uid(), now() + make_interval(mins => v_min)) RETURNING * INTO v_p;
  RETURN jsonb_build_object('id', v_p.id, 'started_at', v_p.started_at, 'ends_at', v_p.ends_at, 'reward', v_p.reward, 'already', false);
END; $$;
REVOKE EXECUTE ON FUNCTION public.start_listen_party(int) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.start_listen_party(int) TO authenticated;

CREATE OR REPLACE FUNCTION public.end_listen_party(p_party uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT soundtrack_is_admin() THEN RAISE EXCEPTION 'Admins only.'; END IF;
  UPDATE listen_parties SET ends_at = now() WHERE id = p_party AND ends_at > now();
END; $$;
REVOKE EXECUTE ON FUNCTION public.end_listen_party(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.end_listen_party(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_listen_party()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_p listen_parties%ROWTYPE; v_claimed boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_p FROM listen_parties WHERE ends_at > now() ORDER BY started_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT EXISTS (SELECT 1 FROM listen_party_claims WHERE party_id = v_p.id AND user_id = auth.uid()) INTO v_claimed;
  RETURN jsonb_build_object('id', v_p.id, 'started_at', v_p.started_at, 'ends_at', v_p.ends_at, 'reward', v_p.reward, 'claimed', v_claimed, 'now', now());
END; $$;
REVOKE EXECUTE ON FUNCTION public.get_listen_party() FROM anon, public;
GRANT EXECUTE ON FUNCTION public.get_listen_party() TO authenticated;

-- Called when the player's YouTube embed starts a song during a party. Restarts the timer for that
-- user (a new song = a new attempt) until they have claimed.
CREATE OR REPLACE FUNCTION public.listen_party_song_start(p_party uuid, p_video_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_p listen_parties%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  SELECT * INTO v_p FROM listen_parties WHERE id = p_party;
  IF NOT FOUND OR v_p.ends_at <= now() OR v_p.started_at > now() THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_active'); END IF;
  IF NOT EXISTS (SELECT 1 FROM soundtrack_tracks WHERE video_id = p_video_id) THEN RETURN jsonb_build_object('ok', false, 'reason', 'unknown_track'); END IF;
  IF EXISTS (SELECT 1 FROM listen_party_claims WHERE party_id = p_party AND user_id = v_user) THEN RETURN jsonb_build_object('ok', false, 'reason', 'claimed'); END IF;
  INSERT INTO listen_party_plays (party_id, user_id, video_id, started_at) VALUES (p_party, v_user, p_video_id, now())
    ON CONFLICT (party_id, user_id) DO UPDATE SET video_id = EXCLUDED.video_id, started_at = now();
  RETURN jsonb_build_object('ok', true);
END; $$;
REVOKE EXECUTE ON FUNCTION public.listen_party_song_start(uuid, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.listen_party_song_start(uuid, text) TO authenticated;

-- Pays once per party when the user has really listened to a whole song: the song must have been
-- started inside the party and at least 90% of its length (minus 5 s slack) must have elapsed on the
-- server clock. A song started before the party ended may still be claimed up to 8 min after the end.
CREATE OR REPLACE FUNCTION public.claim_listen_party(p_party uuid, p_video_id text, p_player_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); v_p listen_parties%ROWTYPE; v_play listen_party_plays%ROWTYPE; v_secs int; v_need numeric;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  SELECT * INTO v_p FROM listen_parties WHERE id = p_party;
  IF NOT FOUND THEN RAISE EXCEPTION 'Listen party not found.'; END IF;
  IF now() > v_p.ends_at + interval '8 minutes' THEN RAISE EXCEPTION 'This listen party is over.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('listen_party:' || p_party::text || ':' || v_user::text));
  IF EXISTS (SELECT 1 FROM listen_party_claims WHERE party_id = p_party AND user_id = v_user) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'already_claimed');
  END IF;
  SELECT seconds INTO v_secs FROM soundtrack_tracks WHERE video_id = p_video_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown track.'; END IF;
  SELECT * INTO v_play FROM listen_party_plays WHERE party_id = p_party AND user_id = v_user;
  IF NOT FOUND OR v_play.video_id <> p_video_id THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'no_song_start');
  END IF;
  IF v_play.started_at < v_p.started_at OR v_play.started_at > v_p.ends_at THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'outside_party');
  END IF;
  v_need := GREATEST(v_secs * 0.9 - 5, 30);
  IF EXTRACT(EPOCH FROM now() - v_play.started_at) < v_need THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'too_fast', 'need_seconds', ceil(v_need));
  END IF;
  INSERT INTO listen_party_claims (party_id, user_id, video_id, sparks) VALUES (p_party, v_user, p_video_id, v_p.reward);
  PERFORM credit_wallet_play(v_user, v_p.reward, 'listen_party', p_party::text, p_player_id);
  RETURN jsonb_build_object('claimed', true, 'sparks', v_p.reward);
END; $$;
REVOKE EXECUTE ON FUNCTION public.claim_listen_party(uuid, text, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.claim_listen_party(uuid, text, text) TO authenticated;
