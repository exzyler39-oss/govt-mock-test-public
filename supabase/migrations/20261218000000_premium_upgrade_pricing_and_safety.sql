-- ============================================================================
-- Migration: Premium Plan Upgrade Pricing & Safety Hardening
-- ============================================================================
-- 1. Updates active `pro` plan target price to ₹349.00.
-- 2. Updates `create_subscription_upgrade_purchase` to calculate:
--      amount_due = target_plan.price - verified_paid_amount
--    from the user's active, verified paid subscription order (never trusts
--    client-supplied prices, blocks expired/cancelled/unpaid/admin-granted/pro
--    subscriptions, prevents duplicate concurrent pending upgrade orders,
--    and marks upgrade orders as excluded from referral commission).
-- 3. Updates `activate_subscription_for_paid_order` and
--    `finalize_subscription_upgrade` to activate upgraded subscriptions safely
--    and idempotently across verify + webhook retries while preserving history.
-- 4. Adds an explicit guard in `credit_referral_reward_for_paid_order` so
--    subscription upgrade orders never credit duplicate referral commissions.
-- ============================================================================

do $$
begin
  if to_regclass('public.plans') is null
     or to_regclass('public.subscriptions') is null
     or to_regclass('public.payment_orders') is null
     or to_regclass('public.user_entitlements') is null then
    raise exception 'Required subscription baseline tables are missing';
  end if;
end $$;

update public.plans
   set price = 349.00,
       updated_at = now()
 where lower(code) = 'pro'
   and is_active = true;

create or replace function public.create_subscription_upgrade_purchase(
  p_user_id uuid,
  p_current_subscription_id uuid,
  p_target_plan_id uuid,
  p_provider text
)
returns table(
  order_id uuid,
  subscription_id uuid,
  current_plan_price numeric,
  target_plan_price numeric,
  credit_amount numeric,
  amount_due numeric,
  currency text,
  remaining_days numeric
)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_current public.subscriptions%rowtype;
  v_current_plan public.plans%rowtype;
  v_target_plan public.plans%rowtype;
  v_verified_paid_amount numeric;
  v_remaining_days numeric;
  v_credit numeric;
  v_amount numeric;
  v_existing_order public.payment_orders%rowtype;
  v_subscription_id uuid;
  v_order_id uuid;
  v_provider text := nullif(btrim(coalesce(p_provider, '')), '');
begin
  if p_user_id is null or p_current_subscription_id is null or p_target_plan_id is null then
    raise exception 'user, current subscription and target plan are required';
  end if;
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'user does not match authenticated session';
  end if;
  if v_provider is null then
    raise exception 'payment provider is required';
  end if;

  -- Serialize upgrade order creation per user to prevent duplicate charges/orders.
  perform pg_advisory_xact_lock(hashtextextended('subscription_upgrade:' || p_user_id::text, 0));

  select * into v_current
  from public.subscriptions s
  where s.id = p_current_subscription_id
    and s.user_id = p_user_id
  for update;

  if v_current.id is null then
    raise exception 'current subscription not found';
  end if;

  if v_current.status <> 'active'
     or (v_current.start_date is not null and v_current.start_date > now())
     or v_current.end_date is null
     or v_current.end_date <= now() then
    raise exception 'current subscription is not eligible for upgrade';
  end if;

  select * into v_current_plan
  from public.plans p
  where p.id = v_current.plan_id;

  if v_current_plan.id is null
     or lower(v_current_plan.code) not in ('starter', 'plus', 'monthly', 'yearly') then
    raise exception 'current plan is not eligible for upgrade';
  end if;

  select * into v_target_plan
  from public.plans p
  where p.id = p_target_plan_id
    and p.is_active = true
  for share;

  if v_target_plan.id is null then
    raise exception 'target plan not found or inactive';
  end if;
  if lower(v_target_plan.code) not in ('plus', 'pro') then
    raise exception 'target plan is not an upgradeable paid tier';
  end if;
  if v_target_plan.price <= v_current_plan.price then
    raise exception 'target plan must cost more than current plan';
  end if;

  -- Require a genuinely verified paid order (excluding tips and zero-amount/admin grants).
  select po.amount
    into v_verified_paid_amount
  from public.payment_orders po
  where po.user_id = p_user_id
    and po.subscription_id = v_current.id
    and po.plan_id = v_current.plan_id
    and lower(po.status) = 'paid'
    and coalesce(po.metadata->>'purpose', 'subscription') <> 'tip'
    and coalesce(po.amount, 0) > 0
  order by po.paid_at desc nulls last, po.created_at desc
  limit 1;

  if v_verified_paid_amount is null or v_verified_paid_amount <= 0 then
    raise exception 'a verified paid subscription order is required to upgrade';
  end if;

  v_remaining_days := greatest(0::numeric, extract(epoch from (v_current.end_date - now())) / 86400.0);
  v_credit := round(least(v_current_plan.price, v_verified_paid_amount), 2);
  v_amount := round(greatest(0::numeric, v_target_plan.price - v_credit), 2);

  if v_amount <= 0 then
    raise exception 'upgrade amount must be greater than zero';
  end if;

  -- Reuse any identical in-flight pending upgrade order for this active subscription.
  select po.* into v_existing_order
  from public.payment_orders po
  join public.subscriptions s on s.id = po.subscription_id
  where po.user_id = p_user_id
    and po.plan_id = p_target_plan_id
    and po.provider = v_provider
    and lower(po.status) = 'pending'
    and po.provider_payment_id is null
    and po.amount = v_amount
    and coalesce(po.metadata->>'type', '') = 'subscription_upgrade'
    and coalesce(po.metadata->>'pricing_model', '') = 'verified_purchase_deduction'
    and coalesce(po.metadata->>'upgrade_from_subscription_id', '') = p_current_subscription_id::text
    and s.status = 'pending'
  order by po.created_at desc
  limit 1
  for update of po;

  if v_existing_order.id is not null then
    return query select
      v_existing_order.id,
      v_existing_order.subscription_id,
      v_current_plan.price,
      v_target_plan.price,
      v_credit,
      v_amount,
      v_target_plan.currency,
      v_remaining_days;
    return;
  end if;

  insert into public.subscriptions (user_id, plan_id, status)
  values (p_user_id, p_target_plan_id, 'pending')
  returning id into v_subscription_id;

  insert into public.payment_orders (
    user_id, plan_id, subscription_id, provider, amount, currency, status, entitlement_type, metadata
  )
  values (
    p_user_id,
    p_target_plan_id,
    v_subscription_id,
    v_provider,
    v_amount,
    v_target_plan.currency,
    'pending',
    'premium',
    jsonb_build_object(
      'type', 'subscription_upgrade',
      'pricing_model', 'verified_purchase_deduction',
      'exclude_referral_commission', true,
      'upgrade_from_subscription_id', p_current_subscription_id,
      'upgrade_from_plan_id', v_current_plan.id,
      'upgrade_from_plan_code', v_current_plan.code,
      'target_plan_id', v_target_plan.id,
      'target_plan_code', v_target_plan.code,
      'verified_paid_amount', v_credit,
      'credit_amount', v_credit,
      'target_plan_price', v_target_plan.price,
      'remaining_days', v_remaining_days
    )
  )
  returning id into v_order_id;

  return query select
    v_order_id,
    v_subscription_id,
    v_current_plan.price,
    v_target_plan.price,
    v_credit,
    v_amount,
    v_target_plan.currency,
    v_remaining_days;
end;
$function$;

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
as $function$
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
  v_is_upgrade boolean := false;
  v_upgrade_from_id uuid;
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

  -- Idempotent return when already activated (handles verify + duplicate webhook safely).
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

  if lower(v_plan_code) not in ('starter', 'plus', 'pro', 'monthly', 'yearly')
     or v_duration_days is null
     or v_duration_days <= 0 then
    raise exception 'subscription plan does not have a valid paid duration';
  end if;

  v_start_date := coalesce(v_order.paid_at, now());
  v_is_upgrade := coalesce(v_order.metadata->>'type', '') = 'subscription_upgrade';
  v_upgrade_from_id := nullif(v_order.metadata->>'upgrade_from_subscription_id', '')::uuid;

  if v_is_upgrade and v_upgrade_from_id is not null then
    select s.* into v_prev_sub
    from public.subscriptions s
    where s.id = v_upgrade_from_id
      and s.user_id = v_subscription.user_id
    for update of s;

    if v_prev_sub.id is not null and v_prev_sub.status = 'active' then
      v_prev_start := coalesce(v_prev_sub.start_date, v_start_date - interval '1 second');
      update public.subscriptions
         set status = 'expired',
             start_date = v_prev_start,
             end_date = greatest(v_start_date, v_prev_start + interval '1 second'),
             updated_at = now()
       where id = v_prev_sub.id;
    end if;
  end if;

  -- Also close any other active subscription so unique active index & date constraints hold.
  select s.* into v_prev_sub
  from public.subscriptions s
  where s.user_id = v_subscription.user_id
    and s.status = 'active'
    and s.id <> v_subscription.id
  order by coalesce(s.end_date, s.created_at) desc
  limit 1
  for update of s;

  if v_prev_sub.id is not null then
    if v_is_upgrade then
      v_effective_base := v_start_date;
    else
      v_effective_base := greatest(v_start_date, coalesce(v_prev_sub.end_date, v_start_date));
    end if;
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
$function$;

create or replace function public.finalize_subscription_upgrade(p_order_id uuid)
returns table(
  order_id uuid,
  old_subscription_id uuid,
  new_subscription_id uuid,
  entitlement_id uuid,
  status text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_order public.payment_orders%rowtype;
  v_old_sub public.subscriptions%rowtype;
  v_new_sub public.subscriptions%rowtype;
  v_old_id uuid;
  v_new_id uuid;
  v_entitlement_id uuid;
  v_new_start timestamptz;
  v_new_end timestamptz;
  v_old_start timestamptz;
  v_duration integer;
  v_plan_code text;
begin
  select * into v_order from public.payment_orders where id = p_order_id for update;
  if v_order.id is null then
    raise exception 'payment order not found';
  end if;
  if v_order.status <> 'paid' then
    raise exception 'payment order must be paid before upgrade finalization';
  end if;
  if coalesce(v_order.metadata->>'type', '') <> 'subscription_upgrade' then
    raise exception 'payment order is not an upgrade order';
  end if;

  v_old_id := nullif(v_order.metadata->>'upgrade_from_subscription_id', '')::uuid;
  v_new_id := v_order.subscription_id;
  if v_old_id is null or v_new_id is null then
    raise exception 'upgrade order is missing subscription references';
  end if;

  select * into v_new_sub
  from public.subscriptions s
  where s.id = v_new_id
    and s.user_id = v_order.user_id
    and s.plan_id = v_order.plan_id
  for update;

  if v_new_sub.id is null then
    raise exception 'new upgrade subscription not found';
  end if;

  -- Idempotent return if already finalized/activated.
  if v_new_sub.status = 'active' then
    select ue.id into v_entitlement_id
    from public.user_entitlements ue
    where ue.user_id = v_order.user_id
      and ue.entitlement_type = 'premium'
      and ue.status = 'active'
    order by ue.created_at desc
    limit 1;

    return query select v_order.id, v_old_id, v_new_id, v_entitlement_id, 'upgraded'::text;
    return;
  end if;

  if v_new_sub.status <> 'pending' then
    raise exception 'new upgrade subscription is not pending';
  end if;

  select * into v_old_sub
  from public.subscriptions s
  where s.id = v_old_id
    and s.user_id = v_order.user_id
  for update;

  if v_old_sub.id is null or v_old_sub.status not in ('active', 'cancelled') then
    raise exception 'old subscription is no longer eligible for upgrade';
  end if;

  select p.code, p.duration_days into v_plan_code, v_duration
  from public.plans p where p.id = v_order.plan_id and p.is_active = true;
  if lower(v_plan_code) not in ('starter', 'plus', 'pro') then
    raise exception 'target upgrade plan is invalid';
  end if;

  v_new_start := coalesce(v_order.paid_at, now());
  v_new_end := v_new_start + make_interval(days => v_duration);
  v_old_start := coalesce(v_old_sub.start_date, v_new_start - interval '1 second');

  update public.subscriptions s
     set status = 'expired',
         start_date = v_old_start,
         end_date = greatest(v_new_start, v_old_start + interval '1 second'),
         updated_at = now()
   where s.id = v_old_id;

  update public.user_entitlements ue
     set status = 'revoked',
         updated_at = now()
   where ue.user_id = v_order.user_id
     and ue.entitlement_type = 'premium'
     and ue.status = 'active';

  update public.subscriptions s
     set status = 'active',
         start_date = v_new_start,
         end_date = v_new_end,
         updated_at = now()
   where s.id = v_new_id;

  insert into public.user_entitlements (user_id, entitlement_type, status, starts_at, expires_at)
  values (v_order.user_id, 'premium', 'active', v_new_start, v_new_end)
  returning id into v_entitlement_id;

  return query select v_order.id, v_old_id, v_new_id, v_entitlement_id, 'upgraded'::text;
end;
$function$;

create or replace function public.credit_referral_reward_for_paid_order(p_payment_order_id uuid)
returns table(
  settled boolean,
  reward_id uuid,
  referrer_user_id uuid,
  gross_reward_paise bigint,
  clawback_offset_paise bigint,
  net_credited_paise bigint
)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_order public.payment_orders%rowtype;
  v_attr public.referral_attributions%rowtype;
  v_existing_reward public.referral_rewards%rowtype;
  v_wallet public.wallet_accounts%rowtype;
  v_settings public.referral_settings%rowtype;
  v_reward_id uuid;
  v_offset bigint := 0;
  v_net bigint := 0;
begin
  if p_payment_order_id is null then
    return;
  end if;

  select * into v_order
  from public.payment_orders
  where id = p_payment_order_id
  for update;

  if v_order.id is null
     or lower(v_order.status) <> 'paid'
     or coalesce(v_order.metadata->>'purpose', 'subscription') = 'tip'
     or coalesce(v_order.metadata->>'type', '') = 'subscription_upgrade'
     or coalesce((v_order.metadata->>'exclude_referral_commission')::boolean, false) = true then
    return;
  end if;

  select * into v_attr
  from public.referral_attributions
  where payment_order_id = p_payment_order_id
  for update;

  if v_attr.id is null then
    return;
  end if;

  select * into v_existing_reward
  from public.referral_rewards
  where payment_order_id = p_payment_order_id
  for update;

  if v_existing_reward.id is not null then
    return query select
      false,
      v_existing_reward.id,
      v_existing_reward.referrer_user_id,
      v_existing_reward.gross_reward_paise,
      v_existing_reward.clawback_offset_paise,
      v_existing_reward.net_credited_paise;
    return;
  end if;

  if v_attr.status <> 'reserved' then
    return;
  end if;

  if v_order.user_id <> v_attr.referred_user_id
     or round(v_order.amount * 100)::bigint <> v_attr.final_amount_paise then
    raise exception 'Paid order does not match referral attribution snapshot';
  end if;

  select * into v_settings
  from public.referral_settings
  where id = 1
  for share;

  if v_settings.id is null then
    raise exception 'Referral settings are not configured';
  end if;

  update public.referral_attributions
     set status = 'applied',
         applied_at = now(),
         updated_at = now()
   where id = v_attr.id;

  update public.referral_coupons
     set redemptions_count = redemptions_count + 1,
         updated_at = now()
   where id = v_attr.coupon_id;

  insert into public.wallet_accounts (user_id)
  values (v_attr.referrer_user_id)
  on conflict (user_id) do nothing;

  select * into v_wallet
  from public.wallet_accounts
  where user_id = v_attr.referrer_user_id
  for update;

  v_offset := least(v_attr.reward_paise, v_wallet.clawback_deficit_paise);
  v_net := v_attr.reward_paise - v_offset;

  update public.wallet_accounts
     set available_balance_paise = available_balance_paise + v_net,
         lifetime_earned_paise = lifetime_earned_paise + v_attr.reward_paise,
         clawback_deficit_paise = clawback_deficit_paise - v_offset,
         updated_at = now()
   where user_id = v_attr.referrer_user_id
   returning * into v_wallet;

  insert into public.referral_rewards (
    attribution_id,
    payment_order_id,
    coupon_id,
    referrer_user_id,
    referred_user_id,
    gross_reward_paise,
    clawback_offset_paise,
    net_credited_paise,
    status,
    available_after,
    available_at
  )
  values (
    v_attr.id,
    v_attr.payment_order_id,
    v_attr.coupon_id,
    v_attr.referrer_user_id,
    v_attr.referred_user_id,
    v_attr.reward_paise,
    v_offset,
    v_net,
    'credited',
    now(),
    now()
  )
  returning id into v_reward_id;

  if v_attr.reward_paise > 0 then
    insert into public.wallet_transactions (
      user_id,
      entry_type,
      direction,
      amount_paise,
      deficit_delta_paise,
      pending_delta_paise,
      reserved_delta_paise,
      balance_after_paise,
      pending_balance_after_paise,
      reserved_balance_after_paise,
      deficit_after_paise,
      reference_type,
      reference_id,
      idempotency_key,
      metadata
    )
    values (
      v_attr.referrer_user_id,
      'reward_credit',
      'credit',
      v_net,
      -v_offset,
      0,
      0,
      v_wallet.available_balance_paise,
      v_wallet.pending_balance_paise,
      v_wallet.reserved_balance_paise,
      v_wallet.clawback_deficit_paise,
      'referral_reward',
      v_reward_id,
      'reward_credit:' || p_payment_order_id::text,
      jsonb_build_object(
        'payment_order_id', p_payment_order_id,
        'coupon_id', v_attr.coupon_id,
        'gross_reward_paise', v_attr.reward_paise,
        'clawback_offset_paise', v_offset,
        'net_credited_paise', v_net,
        'state', 'available'
      )
    )
    on conflict (idempotency_key) do nothing;
  end if;

  return query select
    true,
    v_reward_id,
    v_attr.referrer_user_id,
    v_attr.reward_paise,
    v_offset,
    v_net;
end;
$function$;

create or replace function public.update_own_referral_coupon(
  p_user_id uuid,
  p_coupon_id uuid,
  p_is_active boolean default null,
  p_discount_paise bigint default null,
  p_reward_paise bigint default null
)
returns public.referral_coupons
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_settings public.referral_settings%rowtype;
  v_coupon public.referral_coupons%rowtype;
  v_next_active boolean;
  v_next_discount bigint;
  v_next_reward bigint;
  v_other_active_count integer;
begin
  if p_user_id is null or p_coupon_id is null then
    raise exception 'User and coupon ID are required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('referral_coupon_owner:' || p_user_id::text, 0));

  select * into v_settings from public.referral_settings where id = 1 for share;
  if v_settings.id is null then
    raise exception 'Referral configuration not found';
  end if;

  if not public.is_user_eligible_premium_referrer(p_user_id) then
    raise exception 'An active, paid ₹349 Pro Premium subscription is required to manage referral coupons';
  end if;

  select * into v_coupon
  from public.referral_coupons
  where id = p_coupon_id and owner_user_id = p_user_id
  for update;

  if v_coupon.id is null then
    raise exception 'Referral coupon not found';
  end if;

  v_next_active := coalesce(p_is_active, v_coupon.is_active);
  v_next_discount := coalesce(p_discount_paise, v_coupon.discount_paise);
  v_next_reward := coalesce(p_reward_paise, v_coupon.reward_paise);

  if v_next_active = true then
    if v_settings.referrals_enabled is distinct from true then
      raise exception 'Referral program is currently disabled';
    end if;
    if v_coupon.admin_disabled = true then
      raise exception 'This coupon was disabled by an administrator and cannot be reactivated';
    end if;

    select count(*)
      into v_other_active_count
    from public.referral_coupons rc
    where rc.owner_user_id = p_user_id
      and rc.id <> v_coupon.id
      and rc.is_active = true
      and rc.admin_disabled = false;

    if v_other_active_count >= v_settings.max_active_coupons_per_user then
      raise exception 'Another active coupon already exists for this account';
    end if;
  end if;

  if p_discount_paise is not null or p_reward_paise is not null then
    if v_coupon.admin_disabled = true then
      raise exception 'Admin-disabled coupons cannot be modified';
    end if;
    if v_next_discount < 0 or v_next_reward < 0 or (v_next_discount + v_next_reward) <= 0 then
      raise exception 'Invalid coupon discount and reward split';
    end if;
    if v_next_discount > v_settings.max_discount_paise
       or v_next_reward > v_settings.max_reward_paise
       or (v_next_discount + v_next_reward) > v_settings.reward_pool_paise then
      raise exception 'Coupon split exceeds current administrator limits';
    end if;
  end if;

  update public.referral_coupons
     set is_active = v_next_active,
         discount_paise = v_next_discount,
         reward_paise = v_next_reward,
         updated_at = now()
   where id = v_coupon.id
   returning * into v_coupon;

  return v_coupon;
end;
$$;

revoke all on function public.create_subscription_upgrade_purchase(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.create_subscription_upgrade_purchase(uuid, uuid, uuid, text) to service_role;

revoke all on function public.activate_subscription_for_paid_order(uuid) from public, anon, authenticated;
grant execute on function public.activate_subscription_for_paid_order(uuid) to service_role;

revoke all on function public.finalize_subscription_upgrade(uuid) from public, anon, authenticated;
grant execute on function public.finalize_subscription_upgrade(uuid) to service_role;

revoke all on function public.credit_referral_reward_for_paid_order(uuid) from public, anon, authenticated;
grant execute on function public.credit_referral_reward_for_paid_order(uuid) to service_role;

revoke all on function public.update_own_referral_coupon(uuid, uuid, boolean, bigint, bigint) from public, anon, authenticated;
grant execute on function public.update_own_referral_coupon(uuid, uuid, boolean, bigint, bigint) to service_role;
