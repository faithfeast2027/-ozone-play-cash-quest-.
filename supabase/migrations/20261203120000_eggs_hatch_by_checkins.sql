-- Eggs hatch from Live Map check-ins (Walk & Earn is hidden).
--
-- Each accepted check_in banks 500 m of egg credit into egg_walk_credits (session_id = check_in id),
-- so 1 check-in = 0.5 "km": Common 2 km = 4 check-ins, Rare 5 km = 10, Legendary 10 km = 20.
-- check_ins rows are only written by check_in() (SECURITY DEFINER; no client INSERT policy), so this
-- can't be farmed by hand-inserted rows. The existing walk trigger on walk_sessions is kept.
-- hatch_egg is redefined with the same body; only its "not enough distance" message changes.
-- Idempotent. Does not touch check_in, bank_walk or credit_* behavior.

CREATE OR REPLACE FUNCTION egg_track_checkin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    BEGIN
      INSERT INTO egg_walk_credits (session_id, user_id, distance_m, banked_at)
      VALUES (NEW.id, NEW.user_id, 500, COALESCE(NEW.created_at, now()))
      ON CONFLICT DO NOTHING;
    EXCEPTION WHEN OTHERS THEN NULL;  -- never block a check-in
    END;
  END IF;
  RETURN NEW;
END; $$;
REVOKE EXECUTE ON FUNCTION egg_track_checkin() FROM anon, authenticated, public;

DROP TRIGGER IF EXISTS trg_egg_track_checkin ON check_ins;
CREATE TRIGGER trg_egg_track_checkin AFTER INSERT ON check_ins
  FOR EACH ROW EXECUTE FUNCTION egg_track_checkin();

-- Same body as 20261128040000_eggs_and_riddle_hunts.sql; only the distance message changed.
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
    RAISE EXCEPTION 'Check in % more times to hatch this egg.', ceil((v_e.km * 1000 - v_walked) / 500.0)::int;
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
REVOKE EXECUTE ON FUNCTION hatch_egg(uuid, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION hatch_egg(uuid, text) TO authenticated;
