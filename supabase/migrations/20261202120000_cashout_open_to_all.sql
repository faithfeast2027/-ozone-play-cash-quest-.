-- Dec 2026 economy: cashouts open to every player ($10 / 1,000 sparks min); plot rent is cash for all owners;
-- referral pays the inviter 50 cash sparks ($0.50) once the invited friend claims player level 2. Game sparks stay play-only.
CREATE OR REPLACE FUNCTION public.request_withdrawal(sparks_to_redeem integer, p_method text, p_handle text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid(); v_wallet record; v_withdrawal_id uuid;
  v_handle text := btrim(COALESCE(p_handle, ''));
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'You must be signed in to request a withdrawal.'; END IF;
  IF sparks_to_redeem IS NULL OR sparks_to_redeem < 1000 THEN RAISE EXCEPTION 'Minimum cashout is $10 (1,000 sparks).'; END IF;
  IF p_method IS NULL OR p_method NOT IN ('cashapp', 'paypal') THEN RAISE EXCEPTION 'Choose Cash App or PayPal for your payout.'; END IF;
  IF length(v_handle) < 3 OR length(v_handle) > 100 THEN RAISE EXCEPTION 'Enter your Cash App $cashtag or PayPal email.'; END IF;

  SELECT id, sparks, cashable_sparks INTO v_wallet FROM wallet WHERE user_id = v_user LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No wallet found for your account.'; END IF;
  IF v_wallet.cashable_sparks < sparks_to_redeem THEN
    RAISE EXCEPTION 'Only sparks earned on the Live Map or Walk & Earn can be cashed out. You have % cash-eligible sparks.', v_wallet.cashable_sparks;
  END IF;

  UPDATE wallet SET sparks = sparks - sparks_to_redeem, cashable_sparks = cashable_sparks - sparks_to_redeem, updated_at = now() WHERE id = v_wallet.id;
  INSERT INTO withdrawals (user_id, sparks_used, amount_cents, payout_method, payout_handle)
  VALUES (v_user, sparks_to_redeem, sparks_to_redeem, p_method, v_handle) RETURNING id INTO v_withdrawal_id;
  INSERT INTO spark_ledger (wallet_id, delta, reason, reference) VALUES (v_wallet.id, -sparks_to_redeem, 'withdrawal', v_withdrawal_id::text);
  RETURN v_withdrawal_id;
END; $function$;
REVOKE EXECUTE ON FUNCTION public.request_withdrawal(integer, text, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.request_withdrawal(integer, text, text) TO authenticated;

-- Plot rent cash for everyone
CREATE OR REPLACE FUNCTION public.check_in(p_lat double precision, p_lng double precision, p_accuracy double precision, p_player_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_lat_i integer; v_lng_i integer; v_key text;
  v_last record; v_speed double precision;
  v_today integer; v_plot record; v_owner_today integer;
  v_visitor_reward integer := 5; v_owner_reward integer := 0;
  v_boosted boolean := false; v_boost_bonus integer := 0;
  v_drop record; v_sponsor_bonus integer := 0;
  v_id uuid; v_rent_cash integer := 0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in to check in.'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 85 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'Invalid location.'; END IF;
  IF p_accuracy IS NULL OR p_accuracy > 80 THEN RAISE EXCEPTION 'GPS signal too weak. Step outside and try again.'; END IF;

  v_lat_i := floor(p_lat / 0.0005); v_lng_i := floor(p_lng / 0.0005);
  v_key := v_lat_i || ':' || v_lng_i;

  IF EXISTS (SELECT 1 FROM check_ins WHERE user_id = v_user AND cell_key = v_key AND created_at > now() - interval '6 hours') THEN
    RAISE EXCEPTION 'You already checked in here. Come back in a few hours.';
  END IF;

  SELECT lat, lng, created_at INTO v_last FROM check_ins WHERE user_id = v_user ORDER BY created_at DESC LIMIT 1;
  IF FOUND THEN
    v_speed := geo_distance_m(v_last.lat, v_last.lng, p_lat, p_lng) / GREATEST(extract(epoch FROM now() - v_last.created_at), 1);
    IF v_speed > 55 THEN RAISE EXCEPTION 'Movement looks too fast. Check-in blocked.'; END IF;
  END IF;

  SELECT count(*) INTO v_today FROM check_ins WHERE user_id = v_user AND created_at > now() - interval '24 hours';
  IF v_today >= 30 THEN RAISE EXCEPTION 'Daily check-in limit reached.'; END IF;

  SELECT * INTO v_plot FROM plots WHERE cell_key = v_key FOR UPDATE;
  IF FOUND AND v_plot.owner_id <> v_user THEN
    v_boosted := v_plot.boost_until IS NOT NULL AND v_plot.boost_until > now();
    SELECT COALESCE(sum(owner_reward), 0) INTO v_owner_today FROM check_ins WHERE owner_id = v_plot.owner_id AND created_at > now() - interval '24 hours';
    IF v_owner_today < 300 THEN v_owner_reward := CASE WHEN v_boosted THEN 6 ELSE 2 END; END IF;
    v_visitor_reward := 8;
    IF v_boosted THEN v_boost_bonus := 5; END IF;
  END IF;

  SELECT * INTO v_drop FROM sponsored_drops WHERE cell_key = v_key AND active_until > now() ORDER BY bonus DESC LIMIT 1;
  IF FOUND THEN v_sponsor_bonus := v_drop.bonus; END IF;

  INSERT INTO check_ins (user_id, cell_key, lat, lng, accuracy_m, visitor_reward, owner_id, owner_reward)
  VALUES (v_user, v_key, p_lat, p_lng, p_accuracy, v_visitor_reward + v_boost_bonus + v_sponsor_bonus, CASE WHEN v_plot.owner_id IS NOT NULL AND v_plot.owner_id <> v_user THEN v_plot.owner_id END, v_owner_reward)
  RETURNING id INTO v_id;

  PERFORM credit_wallet_for_user(v_user, v_visitor_reward + v_sponsor_bonus, 'map_check_in', v_id::text, p_player_id);
  IF v_boost_bonus > 0 THEN PERFORM credit_wallet_play(v_user, v_boost_bonus, 'boost_bonus', v_id::text, p_player_id); END IF;
  IF v_owner_reward > 0 THEN
    v_rent_cash := v_owner_reward;  -- plot rent is cash for every owner (Dec 2026)
    IF v_rent_cash > 0 THEN PERFORM credit_wallet_for_user(v_plot.owner_id, v_rent_cash, 'plot_rent_cash', v_id::text); END IF;
    IF v_owner_reward > v_rent_cash THEN PERFORM credit_wallet_play(v_plot.owner_id, v_owner_reward - v_rent_cash, 'plot_visit_reward', v_id::text); END IF;
    UPDATE plots SET visits = visits + 1, earned = earned + v_owner_reward WHERE cell_key = v_key;
  ELSIF v_plot.owner_id IS NOT NULL AND v_plot.owner_id <> v_user THEN
    UPDATE plots SET visits = visits + 1 WHERE cell_key = v_key;
  END IF;

  RETURN jsonb_build_object('cell_key', v_key, 'visitor_reward', v_visitor_reward, 'owner_reward', v_owner_reward,
    'plot_name', v_plot.name, 'owner_name', v_plot.owner_name, 'boost_bonus', v_boost_bonus,
    'sponsor_bonus', v_sponsor_bonus, 'sponsor_name', v_drop.business_name);
END;
$function$;

-- Referral cash: inviter gets 50 cashable sparks when the referred player claims level 2 (ledger reference level_up:N, N>=2), up to 50 friends
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS cash_paid boolean NOT NULL DEFAULT false;
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS cash_paid_at timestamptz;

CREATE OR REPLACE FUNCTION public.referral_cash_on_level() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid; v_ref record; v_paid integer;
BEGIN
  IF NEW.delta <= 0 OR NEW.reference IS NULL OR NEW.reference !~ '^level_up:[0-9]+$' THEN RETURN NEW; END IF;
  IF split_part(NEW.reference, ':', 2)::int < 2 THEN RETURN NEW; END IF;
  SELECT user_id INTO v_user FROM wallet WHERE id = NEW.wallet_id;
  IF v_user IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO v_ref FROM referrals WHERE referred_id = v_user AND NOT cash_paid FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT count(*) INTO v_paid FROM referrals WHERE referrer_id = v_ref.referrer_id AND cash_paid;
  UPDATE referrals SET cash_paid = true, cash_paid_at = now() WHERE referred_id = v_user;
  IF v_paid < 50 THEN
    PERFORM credit_wallet_for_user(v_ref.referrer_id, 50, 'referral_cash', v_user::text);
  END IF;
  RETURN NEW;
END; $$;
REVOKE EXECUTE ON FUNCTION public.referral_cash_on_level() FROM anon, authenticated, public;
DROP TRIGGER IF EXISTS on_ledger_referral_cash ON spark_ledger;
CREATE TRIGGER on_ledger_referral_cash AFTER INSERT ON spark_ledger FOR EACH ROW EXECUTE FUNCTION public.referral_cash_on_level();

-- Inviter's signup bonus is now the cash reward above; the new player still gets 50 play sparks.
CREATE OR REPLACE FUNCTION accept_referral(p_ref uuid, p_player_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_user uuid := auth.uid();
  v_created timestamptz;
  v_reward boolean := false;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  IF p_ref IS NULL OR p_ref = v_user OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_ref) THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  INSERT INTO friendships (user_id, friend_id) VALUES (v_user, p_ref), (p_ref, v_user) ON CONFLICT DO NOTHING;
  SELECT created_at INTO v_created FROM auth.users WHERE id = v_user;
  IF v_created > now() - interval '48 hours' AND NOT EXISTS (SELECT 1 FROM referrals WHERE referred_id = v_user) THEN
    v_reward := true;
    INSERT INTO referrals (referred_id, referrer_id, rewarded) VALUES (v_user, p_ref, true);
    PERFORM play_credit(v_user, 50, 'referral_welcome', p_ref::text, p_player_id);
  END IF;
  RETURN jsonb_build_object('ok', true, 'rewarded', v_reward);
END;
$fn$;
REVOKE EXECUTE ON FUNCTION accept_referral FROM anon, public;
GRANT EXECUTE ON FUNCTION accept_referral TO authenticated;
