-- Golden Bounty: admin drops a live, first-come cash-eligible prize (default 200 sparks = $2) at a spot.
-- First player to physically reach it (<= 60 m, GPS accuracy <= 80 m, sane speed) wins it.
-- Additive only: new tables, policies, functions, realtime entry. Existing functions untouched.

CREATE TABLE IF NOT EXISTS public.golden_bounties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  cell_key text NOT NULL,
  amount integer NOT NULL DEFAULT 200 CHECK (amount BETWEEN 1 AND 500),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  claimed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  claimed_by_name text,
  claimed_at timestamptz
);
CREATE INDEX IF NOT EXISTS golden_bounties_live_idx ON public.golden_bounties(expires_at) WHERE claimed_by IS NULL;
CREATE INDEX IF NOT EXISTS golden_bounties_claimed_idx ON public.golden_bounties(claimed_at DESC);
ALTER TABLE public.golden_bounties ENABLE ROW LEVEL SECURITY;

-- Players see live (unclaimed, unexpired) bounties and ones claimed in the last 24 h; admin sees everything.
DROP POLICY IF EXISTS "read live or recent golden bounties" ON public.golden_bounties;
CREATE POLICY "read live or recent golden bounties" ON public.golden_bounties FOR SELECT TO authenticated
  USING ((claimed_by IS NULL AND expires_at > now()) OR (claimed_at IS NOT NULL AND claimed_at > now() - interval '24 hours'));
DROP POLICY IF EXISTS "admin reads all golden bounties" ON public.golden_bounties;
CREATE POLICY "admin reads all golden bounties" ON public.golden_bounties FOR SELECT TO authenticated
  USING (lower(COALESCE(auth.jwt() ->> 'email', '')) = 'odrich217@gmail.com');
-- No insert/update/delete policies: all writes go through the SECURITY DEFINER RPCs below.

-- Claim attempts (for speed anti-cheat + rate limiting). Private: no policies => no client access.
CREATE TABLE IF NOT EXISTS public.golden_bounty_attempts (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bounty_id uuid NOT NULL REFERENCES public.golden_bounties(id) ON DELETE CASCADE,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  accuracy_m double precision,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS golden_bounty_attempts_user_idx ON public.golden_bounty_attempts(user_id, created_at DESC);
ALTER TABLE public.golden_bounty_attempts ENABLE ROW LEVEL SECURITY;

-- ---------- admin: create ----------
CREATE OR REPLACE FUNCTION public.create_golden_bounty(p_lat double precision, p_lng double precision, p_amount integer DEFAULT 200, p_minutes integer DEFAULT 60)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row public.golden_bounties%ROWTYPE;
  v_amount integer := COALESCE(p_amount, 200);
  v_minutes integer := COALESCE(p_minutes, 60);
BEGIN
  IF auth.uid() IS NULL OR lower(COALESCE(auth.jwt() ->> 'email', '')) <> 'odrich217@gmail.com' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 85 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'Invalid location.'; END IF;
  IF v_amount < 1 OR v_amount > 500 THEN RAISE EXCEPTION 'Amount must be 1-500 sparks.'; END IF;
  IF v_minutes < 5 OR v_minutes > 1440 THEN RAISE EXCEPTION 'Expiry must be 5-1440 minutes.'; END IF;
  INSERT INTO golden_bounties (lat, lng, cell_key, amount, created_by, expires_at)
  VALUES (p_lat, p_lng, floor(p_lat / 0.0005)::bigint || ':' || floor(p_lng / 0.0005)::bigint, v_amount, auth.uid(), now() + make_interval(mins => v_minutes))
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END; $$;
REVOKE EXECUTE ON FUNCTION public.create_golden_bounty(double precision, double precision, integer, integer) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.create_golden_bounty(double precision, double precision, integer, integer) TO authenticated;

-- ---------- admin: end early ----------
CREATE OR REPLACE FUNCTION public.end_golden_bounty(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR lower(COALESCE(auth.jwt() ->> 'email', '')) <> 'odrich217@gmail.com' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE golden_bounties SET expires_at = now() WHERE id = p_id AND claimed_by IS NULL AND expires_at > now();
END; $$;
REVOKE EXECUTE ON FUNCTION public.end_golden_bounty(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.end_golden_bounty(uuid) TO authenticated;

-- ---------- player: claim (first one there wins) ----------
-- Business failures RETURN {ok:false, error} instead of raising, so the attempt row (used by the
-- speed check) is kept. Hard errors (signed out, bad input) raise.
CREATE OR REPLACE FUNCTION public.claim_golden_bounty(p_id uuid, p_lat double precision, p_lng double precision, p_accuracy double precision, p_player_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_b public.golden_bounties%ROWTYPE;
  v_last record; v_speed double precision; v_dist double precision;
  v_name text; v_meta jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in to claim the Golden Bounty.'; END IF;
  IF p_id IS NULL THEN RAISE EXCEPTION 'Bounty not found.'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 85 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'Invalid location.'; END IF;
  IF p_accuracy IS NULL OR p_accuracy > 80 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'GPS signal too weak. Step outside and try again.');
  END IF;

  -- rate limit: one attempt every 2 seconds
  IF EXISTS (SELECT 1 FROM golden_bounty_attempts WHERE user_id = v_user AND created_at > now() - interval '2 seconds') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hold on a sec and tap again.');
  END IF;

  -- speed anti-cheat, same 55 m/s threshold as check_in, against the latest known position
  SELECT lat, lng, created_at INTO v_last FROM (
    SELECT lat, lng, created_at FROM check_ins WHERE user_id = v_user
    UNION ALL
    SELECT lat, lng, created_at FROM golden_bounty_attempts WHERE user_id = v_user
  ) s ORDER BY created_at DESC LIMIT 1;
  IF FOUND THEN
    v_speed := geo_distance_m(v_last.lat, v_last.lng, p_lat, p_lng) / GREATEST(extract(epoch FROM now() - v_last.created_at), 1);
    IF v_speed > 55 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Movement looks too fast. Claim blocked.');
    END IF;
  END IF;

  INSERT INTO golden_bounty_attempts (user_id, bounty_id, lat, lng, accuracy_m) VALUES (v_user, p_id, p_lat, p_lng, p_accuracy);

  SELECT * INTO v_b FROM golden_bounties WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Bounty not found.'); END IF;
  IF v_b.claimed_by IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Too late — someone beat you to it', 'claimed_by_name', v_b.claimed_by_name, 'claimed_at', v_b.claimed_at);
  END IF;
  IF v_b.expires_at <= now() THEN RETURN jsonb_build_object('ok', false, 'error', 'This Golden Bounty expired.'); END IF;
  IF v_b.created_by = v_user THEN RETURN jsonb_build_object('ok', false, 'error', 'You dropped this one — let a player grab it.'); END IF;

  v_dist := geo_distance_m(p_lat, p_lng, v_b.lat, v_b.lng);
  IF v_dist > 60 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Walk closer — you need to be within 60 m (about 200 ft).', 'distance_m', round(v_dist));
  END IF;

  SELECT raw_user_meta_data INTO v_meta FROM auth.users WHERE id = v_user;
  v_name := left(btrim(COALESCE(NULLIF(btrim(v_meta ->> 'username'), ''), NULLIF(btrim(v_meta ->> 'user_name'), ''),
    NULLIF(btrim(v_meta ->> 'display_name'), ''), NULLIF(btrim(v_meta ->> 'full_name'), ''), NULLIF(btrim(v_meta ->> 'name'), ''), 'A player')), 30);

  UPDATE golden_bounties SET claimed_by = v_user, claimed_by_name = v_name, claimed_at = now() WHERE id = p_id;
  PERFORM credit_wallet_for_user(v_user, v_b.amount, 'golden_bounty', v_b.id::text, p_player_id);

  RETURN jsonb_build_object('ok', true, 'id', v_b.id, 'amount', v_b.amount, 'claimed_by_name', v_name, 'claimed_at', now(), 'distance_m', round(v_dist));
END; $$;
REVOKE EXECUTE ON FUNCTION public.claim_golden_bounty(uuid, double precision, double precision, double precision, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.claim_golden_bounty(uuid, double precision, double precision, double precision, text) TO authenticated;

-- ---------- realtime (claimed status updates live) ----------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'golden_bounties') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.golden_bounties;
  END IF;
END $$;
