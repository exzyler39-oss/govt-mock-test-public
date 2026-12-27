-- Direct-to-Available Referral Commission Settlement
-- Target DEV schema (includes reserved_delta_paise / reserved_balance_after_paise).
-- Note: Production must either apply 20261215000000 first or omit reserved_* columns.
-- Preserves:
--   - Order-level idempotency & duplicate webhook protection
--   - Verified-paid-only rule (tips & non-paid orders never earn commission)
--   - Refund/reversal & clawback deficit offset safeguards
--   - Legacy pending reward compatibility (release_mature_referral_rewards & reverse_referral_reward_for_order unchanged)

create or replace function public.credit_referral_reward_for_paid_order(
  p_payment_order_id uuid
)
returns table (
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
as $$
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
     or coalesce(v_order.metadata->>'purpose', 'subscription') = 'tip' then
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

  -- Preserve internal clawback safeguards while crediting directly to Available Balance.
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
$$;

revoke all on function public.credit_referral_reward_for_paid_order(uuid) from public, anon, authenticated;
grant execute on function public.credit_referral_reward_for_paid_order(uuid) to service_role;
