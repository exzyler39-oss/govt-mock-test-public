-- Fix repeat-purchase subscription renewal, protect paid referral attributions
-- from premature release, and harden attribution release guards.

create or replace function public.activate_subscription_for_paid_order(p_order_id uuid)
returns table (
  order_id uuid,
  subscription_id uuid,
  payment_status text,
  subscription_status text,
  start_date timestamptz,
  end_date timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.payment_orders%rowtype;
  v_subscription public.subscriptions%rowtype;
  v_prev_sub public.subscriptions%rowtype;
  v_plan_code text;
  v_duration_days integer;
  v_start_date timestamptz;
  v_prev_start timestamptz;
  v_effective_base timestamptz;
  v_end_date timestamptz;
begin
  select * into v_order from public.payment_orders where id = p_order_id for update;
  if v_order.id is null then
    raise exception 'payment order not found';
  end if;
  if v_order.provider <> 'razorpay' then
    raise exception 'payment order provider mismatch';
  end if;
  if v_order.status <> 'paid' then
    raise exception 'payment order must be paid before subscription activation';
  end if;
  if v_order.subscription_id is null then
    raise exception 'payment order has no subscription';
  end if;

  select s.* into v_subscription from public.subscriptions s where s.id = v_order.subscription_id for update;
  if v_subscription.id is null then
    raise exception 'subscription not found for payment order';
  end if;
  if v_subscription.user_id <> v_order.user_id or v_subscription.plan_id <> v_order.plan_id then
    raise exception 'payment order and subscription mismatch';
  end if;

  if v_subscription.status = 'active' then
    return query select v_order.id, v_subscription.id, v_order.status, v_subscription.status, v_subscription.start_date, v_subscription.end_date;
    return;
  end if;

  if v_subscription.status <> 'pending' then
    raise exception 'subscription is not eligible for activation: %', v_subscription.status;
  end if;

  select p.code, p.duration_days into v_plan_code, v_duration_days
  from public.plans p
  where p.id = v_subscription.plan_id and p.is_active = true
  for share;

  if v_plan_code not in ('starter', 'plus', 'pro', 'monthly', 'yearly')
     or v_duration_days is null
     or v_duration_days <= 0 then
    raise exception 'subscription plan does not have a valid paid duration';
  end if;

  v_start_date := coalesce(v_order.paid_at, now());

  -- Roll over an already-active subscription for repeat buyers so
  -- subscriptions_one_active_per_user_idx and subscriptions_dates_check both hold.
  select s.* into v_prev_sub
  from public.subscriptions s
  where s.user_id = v_subscription.user_id
    and s.status = 'active'
    and s.id <> v_subscription.id
  order by coalesce(s.end_date, s.created_at) desc
  limit 1
  for update of s;

  if v_prev_sub.id is not null then
    v_effective_base := greatest(v_start_date, coalesce(v_prev_sub.end_date, v_start_date));
    v_prev_start := coalesce(v_prev_sub.start_date, v_start_date - interval '1 second');

    update public.subscriptions
       set status = 'expired',
           start_date = v_prev_start,
           end_date = greatest(v_start_date, v_prev_start + interval '1 second'),
           updated_at = now()
     where id = v_prev_sub.id;
  else
    v_effective_base := v_start_date;
  end if;

  v_end_date := v_effective_base + make_interval(days => v_duration_days);

  update public.subscriptions
     set status = 'active',
         start_date = v_start_date,
         end_date = v_end_date,
         updated_at = now()
   where id = v_subscription.id;

  return query select v_order.id, v_subscription.id, v_order.status, 'active'::text, v_start_date, v_end_date;
end;
$$;

revoke all on function public.activate_subscription_for_paid_order(uuid) from public, anon, authenticated;
grant execute on function public.activate_subscription_for_paid_order(uuid) to service_role;

create or replace function public.create_subscription_purchase_with_referral(
  p_user_id uuid,
  p_plan_id uuid,
  p_provider text,
  p_coupon_code text default null
)
returns table (
  order_id uuid,
  subscription_id uuid,
  amount numeric,
  currency text,
  attribution_id uuid,
  original_amount_paise bigint,
  discount_paise bigint,
  final_amount_paise bigint
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan public.plans%rowtype;
  v_settings public.referral_settings%rowtype;
  v_coupon public.referral_coupons%rowtype;
  v_clean_code text := nullif(upper(btrim(coalesce(p_coupon_code, ''))), '');
  v_provider text := btrim(coalesce(p_provider, ''));
  v_original_paise bigint;
  v_discount_paise bigint := 0;
  v_final_paise bigint;
  v_reward_paise bigint := 0;
  v_final_rupees numeric(12,2);
  v_existing_po public.payment_orders%rowtype;
  v_existing_attr public.referral_attributions%rowtype;
  v_subscription_id uuid;
  v_order_id uuid;
  v_attribution_id uuid;
  v_existing_coupon_id text;
  v_paid_attr_order_id uuid;
begin
  if p_user_id is null or p_plan_id is null then
    raise exception 'user and plan are required';
  end if;
  if v_provider = '' then
    raise exception 'payment provider is required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('referral_buyer:' || p_user_id::text, 0));

  select * into v_plan from public.plans where id = p_plan_id and is_active = true for share;
  if v_plan.id is null then
    raise exception 'active plan not found';
  end if;
  if v_plan.code not in ('starter', 'plus', 'pro') then
    raise exception 'only active tiered paid plans can be purchased';
  end if;

  v_original_paise := round(v_plan.price * 100)::bigint;
  if v_original_paise <= 0 then
    raise exception 'plan amount must be positive';
  end if;

  if v_clean_code is not null then
    select * into v_settings from public.referral_settings where id = 1 for share;
    if v_settings.id is null or v_settings.referrals_enabled is distinct from true then
      raise exception 'referral coupons are currently unavailable';
    end if;

    if v_clean_code !~ '^[A-Z0-9]{4,20}$' then
      raise exception 'invalid referral coupon code';
    end if;

    select * into v_coupon from public.referral_coupons where code = v_clean_code for share;
    if v_coupon.id is null or v_coupon.admin_disabled is true or v_coupon.is_active is distinct from true then
      raise exception 'referral coupon is invalid or inactive';
    end if;

    if v_coupon.owner_user_id = p_user_id then
      raise exception 'self-referral is not allowed';
    end if;

    if not public.is_user_eligible_premium_referrer(v_coupon.owner_user_id) then
      raise exception 'referral coupon owner no longer holds an active Premium subscription';
    end if;

    if v_coupon.discount_paise > v_settings.max_discount_paise
       or v_coupon.reward_paise > v_settings.max_reward_paise
       or (v_coupon.discount_paise + v_coupon.reward_paise) > v_settings.reward_pool_paise then
      raise exception 'coupon split exceeds current referral limits';
    end if;

    v_discount_paise := v_coupon.discount_paise;
    v_reward_paise := v_coupon.reward_paise;
    v_final_paise := v_original_paise - v_discount_paise;

    if v_final_paise < v_settings.min_payable_paise then
      raise exception 'discounted amount is below the minimum payable amount';
    end if;
  else
    v_final_paise := v_original_paise;
  end if;

  v_final_rupees := round(v_final_paise::numeric / 100.0, 2);

  select po.* into v_existing_po
  from public.payment_orders po
  join public.subscriptions s on s.id = po.subscription_id
  where po.user_id = p_user_id
    and po.plan_id = p_plan_id
    and po.provider = v_provider
    and po.status in ('created', 'pending')
    and s.user_id = p_user_id
    and s.plan_id = p_plan_id
    and s.status = 'pending'
  order by po.created_at desc
  limit 1
  for update of po, s;

  if v_existing_po.id is not null then
    v_existing_coupon_id := coalesce(v_existing_po.metadata->'referral'->>'coupon_id', '');
    if v_existing_coupon_id = coalesce(v_coupon.id::text, '')
       and v_existing_po.amount = v_final_rupees then
      select * into v_existing_attr
      from public.referral_attributions
      where payment_order_id = v_existing_po.id;

      if v_coupon.id is null or (
        v_existing_attr.id is not null
        and v_existing_attr.status = 'reserved'
        and v_existing_attr.discount_paise = v_discount_paise
        and v_existing_attr.reward_paise = v_reward_paise
      ) then
        return query select
          v_existing_po.id,
          v_existing_po.subscription_id,
          v_existing_po.amount,
          v_existing_po.currency,
          v_existing_attr.id,
          v_original_paise,
          v_discount_paise,
          v_final_paise;
        return;
      end if;
    end if;

    v_subscription_id := v_existing_po.subscription_id;
    update public.payment_orders
       set status = 'cancelled',
           updated_at = now()
     where id = v_existing_po.id;
  end if;

  -- Settle any earlier paid order whose attribution is still 'reserved' first so a repeat
  -- buyer can open a fresh checkout without losing the prior paid order's reward or
  -- colliding with referral_attributions_one_reserved_buyer_uidx.
  for v_paid_attr_order_id in
    select ra.payment_order_id
    from public.referral_attributions ra
    join public.payment_orders po on po.id = ra.payment_order_id
    where ra.referred_user_id = p_user_id
      and ra.status = 'reserved'
      and lower(po.status) = 'paid'
    for update of ra, po
  loop
    perform public.credit_referral_reward_for_paid_order(v_paid_attr_order_id);
  end loop;

  -- Release only stale/unpaid reserved attributions whose payment order is NOT paid.
  update public.referral_attributions ra
     set status = 'released',
         released_at = now(),
         updated_at = now()
   where ra.referred_user_id = p_user_id
     and ra.status = 'reserved'
     and not exists (
       select 1
       from public.payment_orders po
       where po.id = ra.payment_order_id
         and lower(po.status) = 'paid'
     );

  update public.payment_orders po
     set status = 'cancelled',
         updated_at = now()
  from public.referral_attributions ra
  where ra.payment_order_id = po.id
    and ra.referred_user_id = p_user_id
    and ra.status = 'released'
    and lower(po.status) in ('created', 'pending');

  if v_subscription_id is null then
    insert into public.subscriptions (user_id, plan_id, status)
    values (p_user_id, p_plan_id, 'pending')
    returning id into v_subscription_id;
  end if;

  insert into public.payment_orders (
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
  values (
    p_user_id,
    p_plan_id,
    v_subscription_id,
    v_provider,
    v_final_rupees,
    v_plan.currency,
    'pending',
    'premium',
    jsonb_build_object(
      'subscription_id', v_subscription_id,
      'plan_code', v_plan.code,
      'original_amount_paise', v_original_paise,
      'discount_paise', v_discount_paise,
      'final_amount_paise', v_final_paise
    ) || case when v_coupon.id is not null then
      jsonb_build_object(
        'referral',
        jsonb_build_object(
          'coupon_id', v_coupon.id,
          'coupon_code', v_coupon.code,
          'referrer_user_id', v_coupon.owner_user_id,
          'discount_paise', v_discount_paise,
          'reward_paise', v_reward_paise
        )
      )
    else '{}'::jsonb end
  )
  returning id into v_order_id;

  if v_coupon.id is not null then
    insert into public.referral_attributions (
      payment_order_id,
      coupon_id,
      referrer_user_id,
      referred_user_id,
      plan_id,
      original_amount_paise,
      discount_paise,
      final_amount_paise,
      reward_paise,
      reward_pool_snapshot_paise,
      status
    )
    values (
      v_order_id,
      v_coupon.id,
      v_coupon.owner_user_id,
      p_user_id,
      p_plan_id,
      v_original_paise,
      v_discount_paise,
      v_final_paise,
      v_reward_paise,
      v_settings.reward_pool_paise,
      'reserved'
    )
    returning id into v_attribution_id;
  end if;

  return query select
    v_order_id,
    v_subscription_id,
    v_final_rupees,
    v_plan.currency,
    v_attribution_id,
    v_original_paise,
    v_discount_paise,
    v_final_paise;
end;
$$;

revoke all on function public.create_subscription_purchase_with_referral(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_subscription_purchase_with_referral(uuid, uuid, text, text) to service_role;

create or replace function public.release_referral_attribution_for_order(
  p_payment_order_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
begin
  if p_payment_order_id is null then
    return false;
  end if;

  update public.referral_attributions ra
     set status = 'released',
         released_at = now(),
         updated_at = now()
   where ra.payment_order_id = p_payment_order_id
     and ra.status = 'reserved'
     and not exists (
       select 1
       from public.payment_orders po
       where po.id = ra.payment_order_id
         and lower(po.status) = 'paid'
     );

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.release_referral_attribution_for_order(uuid) from public, anon, authenticated;
grant execute on function public.release_referral_attribution_for_order(uuid) to service_role;
