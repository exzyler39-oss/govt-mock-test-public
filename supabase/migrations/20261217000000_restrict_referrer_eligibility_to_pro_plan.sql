-- Restrict referral coupon creation and management eligibility strictly to active, paid Pro subscribers.

create or replace function public.is_user_eligible_premium_referrer(
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    p_user_id is not null
    and exists (
      select 1
      from public.subscriptions s
      join public.plans p on p.id = s.plan_id
      where s.user_id = p_user_id
        and s.status = 'active'
        and lower(p.code) = 'pro'
        and coalesce(p.price, 0) > 0
        and s.start_date is not null
        and s.start_date <= now()
        and (s.end_date is null or s.end_date > now())
        and exists (
          select 1
          from public.payment_orders po
          where po.user_id = p_user_id
            and po.subscription_id = s.id
            and po.plan_id = s.plan_id
            and lower(po.status) = 'paid'
            and coalesce(po.metadata->>'purpose', 'subscription') <> 'tip'
            and coalesce(po.amount, 0) > 0
        )
    )
    and exists (
      select 1
      from public.user_entitlements ue
      where ue.user_id = p_user_id
        and ue.entitlement_type = 'premium'
        and ue.status = 'active'
        and ue.starts_at <= now()
        and (ue.expires_at is null or ue.expires_at > now())
    );
$$;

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
    raise exception 'An active, paid ₹379 Pro Premium subscription is required to manage referral coupons';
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

revoke all on function public.is_user_eligible_premium_referrer(uuid) from public, anon, authenticated;
grant execute on function public.is_user_eligible_premium_referrer(uuid) to service_role;

revoke all on function public.update_own_referral_coupon(uuid, uuid, boolean, bigint, bigint) from public, anon, authenticated;
grant execute on function public.update_own_referral_coupon(uuid, uuid, boolean, bigint, bigint) to service_role;
