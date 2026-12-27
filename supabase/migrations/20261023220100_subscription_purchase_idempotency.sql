CREATE OR REPLACE FUNCTION public.create_subscription_purchase(
  p_user_id uuid,
  p_plan_id uuid,
  p_provider text
)
RETURNS TABLE(
  order_id uuid,
  subscription_id uuid,
  amount numeric,
  currency text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_plan_code text;
  v_amount numeric;
  v_currency text;
  v_subscription_id uuid;
  v_order_id uuid;
  v_existing_amount numeric;
  v_existing_currency text;
BEGIN
  IF p_user_id IS NULL OR p_plan_id IS NULL THEN
    RAISE EXCEPTION 'user and plan are required';
  END IF;

  IF p_provider IS NULL OR btrim(p_provider) = '' THEN
    RAISE EXCEPTION 'payment provider is required';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      p_user_id::text || ':' || p_provider || ':' || p_plan_id::text,
      0
    )
  );

  SELECT code, price, currency
  INTO v_plan_code, v_amount, v_currency
  FROM public.plans
  WHERE id = p_plan_id
    AND is_active = true
  FOR SHARE;

  IF v_plan_code IS NULL THEN
    RAISE EXCEPTION 'active plan not found';
  END IF;

  IF v_plan_code NOT IN ('monthly', 'yearly') THEN
    RAISE EXCEPTION 'only paid subscription plans can be purchased';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.payment_orders AS po
    WHERE po.user_id = p_user_id
      AND po.plan_id = p_plan_id
      AND po.provider = p_provider
      AND lower(po.status) = 'paid'
  ) THEN
    RAISE EXCEPTION 'a payment for this plan is already recorded'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT po.id, po.subscription_id, po.amount, po.currency
  INTO v_order_id, v_subscription_id, v_existing_amount, v_existing_currency
  FROM public.payment_orders AS po
  JOIN public.subscriptions AS s
    ON s.id = po.subscription_id
  WHERE po.user_id = p_user_id
    AND po.plan_id = p_plan_id
    AND po.provider = p_provider
    AND lower(po.status) IN ('pending', 'created')
    AND lower(s.status) = 'pending'
  ORDER BY po.created_at DESC
  LIMIT 1
  FOR UPDATE OF po, s;

  IF v_order_id IS NOT NULL THEN
    RETURN QUERY
    SELECT v_order_id, v_subscription_id, v_existing_amount, v_existing_currency;
    RETURN;
  END IF;

  INSERT INTO public.subscriptions (user_id, plan_id, status)
  VALUES (p_user_id, p_plan_id, 'pending')
  RETURNING id INTO v_subscription_id;

  INSERT INTO public.payment_orders (
    user_id,
    plan_id,
    subscription_id,
    provider,
    amount,
    currency,
    status,
    entitlement_type,
    metadata
  )
  VALUES (
    p_user_id,
    p_plan_id,
    v_subscription_id,
    p_provider,
    v_amount,
    v_currency,
    'pending',
    'premium',
    jsonb_build_object(
      'subscription_id', v_subscription_id,
      'plan_code', v_plan_code
    )
  )
  RETURNING id INTO v_order_id;

  RETURN QUERY
  SELECT v_order_id, v_subscription_id, v_amount, v_currency;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_subscription_purchase(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_subscription_purchase(uuid, uuid, text)
  TO postgres, service_role;
