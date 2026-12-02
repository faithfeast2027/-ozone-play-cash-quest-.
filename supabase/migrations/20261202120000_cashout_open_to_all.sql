-- Cashouts open to every signed-in player (no subscription needed). Minimum 1,000 sparks ($10).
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
