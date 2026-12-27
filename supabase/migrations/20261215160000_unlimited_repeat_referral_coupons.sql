-- Allow unlimited repeat referral coupon usage per student across renewals and subsequent purchases
-- Preserves single-commission-per-order uniqueness, duplicate webhook protection, self-referral blocks,
-- disabled/paused coupon rejection, and strict order-level refund isolation.

-- 1. Remove the artificial one-applied-attribution-per-buyer lifetime limit
drop index if exists public.referral_attributions_one_applied_buyer_uidx;

-- Supporting index for buyer purchase-wise attribution lookups & Admin repeat-buyer analytics
create index if not exists referral_attributions_referred_status_created_idx
  on public.referral_attributions (referred_user_id, status, created_at desc);

-- 2. Update default referral policy flag so unlimited repeat purchases are enabled by default
alter table public.referral_settings
  alter column first_paid_purchase_only set default false;

update public.referral_settings
   set first_paid_purchase_only = false,
       updated_at = now()
 where id = 1
   and first_paid_purchase_only is distinct from false;

-- 3. Remove first-purchase-only checks from checkout coupon validation
create or replace function public.validate_referral_coupon_for_checkout(
  p_user_id uuid,
  p_plan_id uuid,
  p_coupon_code text,
  p_purchase_type text default 'purchase'::text
)
returns table(
  valid boolean,
  error_message text,
  coupon_id uuid,
  code text,
  referrer_user_id uuid,
  original_amount_paise bigint,
  discount_paise bigint,
  final_amount_paise bigint,
  reward_paise bigint,
  currency text
)
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_settings public.referral_settings%rowtype;
  v_plan public.plans%rowtype;
  v_coupon public.referral_coupons%rowtype;
  v_code text := upper(btrim(coalesce(p_coupon_code, '')));
  v_original_paise bigint;
  v_final_paise bigint;
begin
  if p_plan_id is null then
    return query select false, 'A valid plan is required.', null::uuid, null::text, null::uuid, 0::bigint, 0::bigint, 0::bigint, 0::bigint, 'INR'::text;
    return;
  end if;

  select * into v_plan from public.plans where id = p_plan_id;
  if v_plan.id is null or v_plan.is_active is distinct from true then
    return query select false, 'Selected plan was not found or is inactive.', null::uuid, null::text, null::uuid, 0::bigint, 0::bigint, 0::bigint, 0::bigint, 'INR'::text;
    return;
  end if;

  if v_plan.code not in ('starter', 'plus', 'pro') or coalesce(v_plan.price, 0) <= 0 then
    return query select false, 'Selected plan is not eligible for referral checkout.', null::uuid, null::text, null::uuid, 0::bigint, 0::bigint, 0::bigint, 0::bigint, coalesce(v_plan.currency, 'INR');
    return;
  end if;

  v_original_paise := round(v_plan.price * 100)::bigint;

  select * into v_settings from public.referral_settings where id = 1;
  if v_settings.id is null or v_settings.referrals_enabled is distinct from true then
    return query select false, 'Referral coupons are currently unavailable.', null::uuid, null::text, null::uuid, v_original_paise, 0::bigint, v_original_paise, 0::bigint, v_plan.currency;
    return;
  end if;

  if coalesce(p_purchase_type, 'purchase') <> 'purchase' and v_settings.exclude_upgrades is true then
    return query select false, 'Referral coupons cannot be applied to plan upgrades.', null::uuid, null::text, null::uuid, v_original_paise, 0::bigint, v_original_paise, 0::bigint, v_plan.currency;
    return;
  end if;

  if v_code !~ '^[A-Z0-9]{4,20}$' then
    return query select false, 'Enter a valid referral coupon code.', null::uuid, null::text, null::uuid, v_original_paise, 0::bigint, v_original_paise, 0::bigint, v_plan.currency;
    return;
  end if;

  select * into v_coupon from public.referral_coupons where referral_coupons.code = v_code;
  if v_coupon.id is null or v_coupon.admin_disabled is true or v_coupon.is_active is distinct from true then
    return query select false, 'This referral coupon is invalid or inactive.', null::uuid, null::text, null::uuid, v_original_paise, 0::bigint, v_original_paise, 0::bigint, v_plan.currency;
    return;
  end if;

  if p_user_id is not null and v_coupon.owner_user_id = p_user_id then
    return query select false, 'You cannot apply your own referral coupon.', null::uuid, null::text, null::uuid, v_original_paise, 0::bigint, v_original_paise, 0::bigint, v_plan.currency;
    return;
  end if;

  if not public.is_user_eligible_premium_referrer(v_coupon.owner_user_id) then
    return query select false, 'This referral coupon is currently ineligible because the referrer membership is inactive.', null::uuid, null::text, null::uuid, v_original_paise, 0::bigint, v_original_paise, 0::bigint, v_plan.currency;
    return;
  end if;

  if v_coupon.discount_paise > v_settings.max_discount_paise
     or v_coupon.reward_paise > v_settings.max_reward_paise
     or (v_coupon.discount_paise + v_coupon.reward_paise) > v_settings.reward_pool_paise then
    return query select false, 'This coupon split exceeds current referral limits.', null::uuid, null::text, null::uuid, v_original_paise, 0::bigint, v_original_paise, 0::bigint, v_plan.currency;
    return;
  end if;

  v_final_paise := v_original_paise - v_coupon.discount_paise;
  if v_final_paise < v_settings.min_payable_paise then
    return query select false, 'This coupon cannot be applied because the payable total is below the minimum allowed amount.', null::uuid, null::text, null::uuid, v_original_paise, 0::bigint, v_original_paise, 0::bigint, v_plan.currency;
    return;
  end if;

  return query select
    true,
    null::text,
    v_coupon.id,
    v_coupon.code,
    v_coupon.owner_user_id,
    v_original_paise,
    v_coupon.discount_paise,
    v_final_paise,
    v_coupon.reward_paise,
    v_plan.currency;
end;
$function$;

revoke all on function public.validate_referral_coupon_for_checkout(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.validate_referral_coupon_for_checkout(uuid, uuid, text, text) to service_role;

-- 4. Remove first-purchase-only checks from subscription purchase creation
create or replace function public.create_subscription_purchase_with_referral(
  p_user_id uuid,
  p_plan_id uuid,
  p_provider text,
  p_coupon_code text default null::text
)
returns table(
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
set search_path to 'public', 'pg_temp'
as $function$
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

  update public.referral_attributions
     set status = 'released',
         released_at = now(),
         updated_at = now()
   where referred_user_id = p_user_id
     and status = 'reserved';

  update public.payment_orders po
     set status = 'cancelled',
         updated_at = now()
  from public.referral_attributions ra
  where ra.payment_order_id = po.id
    and ra.referred_user_id = p_user_id
    and ra.status = 'released'
    and po.status in ('created', 'pending');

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
$function$;

revoke all on function public.create_subscription_purchase_with_referral(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_subscription_purchase_with_referral(uuid, uuid, text, text) to service_role;

-- 5. Support seamless subscription renewal & repeat purchases without hitting subscriptions_one_active_per_user_idx
create or replace function public.activate_subscription_with_plan_duration(
  p_subscription_id uuid,
  p_start_date timestamp with time zone default now()
)
returns table(subscription_id uuid, start_date timestamp with time zone, end_date timestamp with time zone)
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_user_id uuid;
  v_plan_code text;
  v_duration_days integer;
  v_end_date timestamptz;
  v_status text;
  v_prev_sub public.subscriptions%rowtype;
  v_prev_start timestamptz;
  v_effective_base timestamptz;
begin
  select s.user_id, s.status, p.code, p.duration_days
    into v_user_id, v_status, v_plan_code, v_duration_days
  from public.subscriptions s
  join public.plans p on p.id = s.plan_id
  where s.id = p_subscription_id
  for update of s;

  if v_status is null then
    raise exception 'subscription not found';
  end if;

  if v_status <> 'pending' then
    raise exception 'only pending subscriptions can be activated';
  end if;

  if v_plan_code not in ('starter', 'plus', 'pro', 'monthly', 'yearly')
     or v_duration_days is null
     or v_duration_days <= 0 then
    raise exception 'subscription plan does not have a valid paid duration';
  end if;

  if p_start_date is null then
    raise exception 'start date is required';
  end if;

  -- If the student already has an active subscription (e.g., renewing early),
  -- carry forward remaining paid time and close the prior active row cleanly so
  -- subscriptions_one_active_per_user_idx and subscriptions_dates_check both hold.
  select * into v_prev_sub
  from public.subscriptions s
  where s.user_id = v_user_id
    and s.status = 'active'
    and s.id <> p_subscription_id
  order by coalesce(s.end_date, s.created_at) desc
  limit 1
  for update of s;

  if v_prev_sub.id is not null then
    v_effective_base := greatest(p_start_date, coalesce(v_prev_sub.end_date, p_start_date));
    v_prev_start := coalesce(v_prev_sub.start_date, p_start_date - interval '1 second');

    update public.subscriptions
       set status = 'expired',
           start_date = v_prev_start,
           end_date = greatest(p_start_date, v_prev_start + interval '1 second'),
           updated_at = now()
     where id = v_prev_sub.id;
  else
    v_effective_base := p_start_date;
  end if;

  v_end_date := v_effective_base + make_interval(days => v_duration_days);

  update public.subscriptions
     set status = 'active',
         start_date = p_start_date,
         end_date = v_end_date,
         updated_at = now()
   where id = p_subscription_id;

  return query select p_subscription_id, p_start_date, v_end_date;
end;
$function$;

revoke all on function public.activate_subscription_with_plan_duration(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.activate_subscription_with_plan_duration(uuid, timestamptz) to service_role;

-- 6. Ensure admin_update_referral_settings never re-enables lifetime one-time restriction
create or replace function public.admin_update_referral_settings(
  p_actor_id uuid,
  p_referrals_enabled boolean,
  p_reward_pool_paise bigint,
  p_max_discount_paise bigint,
  p_max_reward_paise bigint,
  p_min_payable_paise bigint,
  p_max_active_coupons_per_user integer,
  p_first_paid_purchase_only boolean,
  p_exclude_upgrades boolean,
  p_withdrawals_enabled boolean,
  p_kyc_hold_active boolean,
  p_kyc_hold_reason text,
  p_min_withdrawal_paise bigint
)
returns referral_settings
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_before public.referral_settings%rowtype;
  v_after public.referral_settings%rowtype;
begin
  if not public.has_admin_permission(p_actor_id, 'settings.manage') then
    raise exception 'Super admin permission required for global referral settings';
  end if;

  if p_reward_pool_paise is null or p_reward_pool_paise < 0
     or p_max_discount_paise is null or p_max_discount_paise < 0 or p_max_discount_paise > p_reward_pool_paise
     or p_max_reward_paise is null or p_max_reward_paise < 0 or p_max_reward_paise > p_reward_pool_paise
     or p_min_payable_paise is null or p_min_payable_paise < 100
     or p_max_active_coupons_per_user is null or p_max_active_coupons_per_user < 1
     or p_min_withdrawal_paise is null or p_min_withdrawal_paise < 100
     or char_length(btrim(coalesce(p_kyc_hold_reason, ''))) not between 1 and 500 then
    raise exception 'Invalid referral policy settings payload';
  end if;

  if p_withdrawals_enabled = true and p_kyc_hold_active = false then
    raise exception 'Enabling live withdrawals requires compliance workflow sign-off';
  end if;

  select * into v_before from public.referral_settings where id = 1 for update;
  if v_before.id is null then
    raise exception 'Referral configuration row not found';
  end if;

  update public.referral_settings
     set referrals_enabled = coalesce(p_referrals_enabled, v_before.referrals_enabled),
         reward_pool_paise = p_reward_pool_paise,
         max_discount_paise = p_max_discount_paise,
         max_reward_paise = p_max_reward_paise,
         min_payable_paise = p_min_payable_paise,
         max_active_coupons_per_user = p_max_active_coupons_per_user,
         first_paid_purchase_only = false,
         exclude_upgrades = coalesce(p_exclude_upgrades, v_before.exclude_upgrades),
         withdrawals_enabled = coalesce(p_withdrawals_enabled, v_before.withdrawals_enabled),
         kyc_hold_active = coalesce(p_kyc_hold_active, v_before.kyc_hold_active),
         kyc_hold_reason = btrim(p_kyc_hold_reason),
         min_withdrawal_paise = p_min_withdrawal_paise,
         updated_by = p_actor_id,
         updated_at = now()
   where id = 1
   returning * into v_after;

  insert into public.admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
  values (
    p_actor_id,
    'referral_settings.updated',
    'referral_settings',
    null,
    jsonb_build_object(
      'previous_reward_pool_paise', v_before.reward_pool_paise,
      'next_reward_pool_paise', v_after.reward_pool_paise,
      'previous_referrals_enabled', v_before.referrals_enabled,
      'next_referrals_enabled', v_after.referrals_enabled,
      'first_paid_purchase_only', v_after.first_paid_purchase_only,
      'kyc_hold_active', v_after.kyc_hold_active,
      'withdrawals_enabled', v_after.withdrawals_enabled
    )
  );

  return v_after;
end;
$function$;

revoke all on function public.admin_update_referral_settings(uuid, boolean, bigint, bigint, bigint, bigint, integer, boolean, boolean, boolean, boolean, text, bigint) from public, anon, authenticated;
grant execute on function public.admin_update_referral_settings(uuid, boolean, bigint, bigint, bigint, bigint, integer, boolean, boolean, boolean, boolean, text, bigint) to service_role;
