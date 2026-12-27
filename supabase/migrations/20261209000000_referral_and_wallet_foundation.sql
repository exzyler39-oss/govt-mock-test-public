-- ============================================================================
-- Referral & Wallet System — Phase A Foundation
-- Additive forward migration extending existing auth/admin/payment/subscription
-- foundations with strict server-side integrity, integer-paise accounting,
-- immutable ledger enforcement, compliance-hold gating, and RBAC isolation.
--
-- Prerequisites:
--   * public.admin_roles, public.admin_audit_logs
--   * public.plans, public.subscriptions, public.payment_orders, public.user_entitlements
--   * public.transition_payment_order_status(uuid, text, text)
-- Do NOT execute directly against Production without explicit staged rollout.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend Admin RBAC Permissions (Decision 5)
--    Adds 'referrals.view' and 'referrals.manage' to super_admin and admin.
--    moderator stays unchanged; global settings/KYC controls remain settings.manage (super_admin).
-- ----------------------------------------------------------------------------
create or replace function public.has_admin_permission(
  p_user_id uuid,
  p_permission text
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select exists (
    select 1
    from public.admin_roles ar
    where ar.user_id = p_user_id
      and ar.is_active = true
      and case ar.role
        when 'super_admin' then p_permission in (
          'dashboard.view',
          'students.view', 'students.manage',
          'exam.manage', 'tests.manage', 'questions.manage',
          'results.view', 'answers.review',
          'payments.view', 'payments.manage', 'verification.manage',
          'referrals.view', 'referrals.manage',
          'support.manage',
          'admins.manage', 'audit.view', 'settings.manage'
        )
        when 'admin' then p_permission in (
          'dashboard.view',
          'students.view', 'students.manage',
          'exam.manage', 'tests.manage', 'questions.manage',
          'results.view', 'answers.review',
          'payments.view', 'payments.manage', 'verification.manage',
          'referrals.view', 'referrals.manage',
          'support.manage', 'audit.view'
        )
        when 'moderator' then p_permission in (
          'dashboard.view',
          'students.view',
          'results.view', 'answers.review',
          'support.manage'
        )
        else false
      end
  );
$function$;

revoke all on function public.has_admin_permission(uuid, text) from public, anon, authenticated;
grant execute on function public.has_admin_permission(uuid, text) to service_role;

-- ----------------------------------------------------------------------------
-- 2. Global Referral & Wallet Policy Configuration (Decision 1 & KYC Hold)
-- ----------------------------------------------------------------------------
create table if not exists public.referral_settings (
  id integer primary key default 1 check (id = 1),
  referrals_enabled boolean not null default true,
  reward_pool_paise bigint not null,
  max_discount_paise bigint not null,
  max_reward_paise bigint not null,
  min_payable_paise bigint not null,
  max_active_coupons_per_user integer not null default 1,
  first_paid_purchase_only boolean not null default true,
  exclude_upgrades boolean not null default true,
  withdrawals_enabled boolean not null default false,
  kyc_hold_active boolean not null default true,
  reward_hold_days integer,
  kyc_hold_reason text not null,
  min_withdrawal_paise bigint not null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint referral_settings_pool_check check (reward_pool_paise >= 0),
  constraint referral_settings_discount_cap_check check (
    max_discount_paise >= 0 and max_discount_paise <= reward_pool_paise
  ),
  constraint referral_settings_reward_cap_check check (
    max_reward_paise >= 0 and max_reward_paise <= reward_pool_paise
  ),
  constraint referral_settings_min_payable_check check (min_payable_paise >= 100),
  constraint referral_settings_max_active_coupons_check check (max_active_coupons_per_user >= 1),
  constraint referral_settings_min_withdrawal_check check (min_withdrawal_paise >= 100),
  constraint referral_settings_reward_hold_days_check check (
    reward_hold_days is null or (reward_hold_days >= 1 and reward_hold_days <= 90)
  ),
  constraint referral_settings_kyc_hold_reason_check check (char_length(btrim(kyc_hold_reason)) between 1 and 500)
);

insert into public.referral_settings (
  id,
  referrals_enabled,
  reward_pool_paise,
  max_discount_paise,
  max_reward_paise,
  min_payable_paise,
  max_active_coupons_per_user,
  first_paid_purchase_only,
  exclude_upgrades,
  withdrawals_enabled,
  kyc_hold_active,
  reward_hold_days,
  kyc_hold_reason,
  min_withdrawal_paise
)
values (
  1,
  true,
  10000,
  10000,
  10000,
  100,
  1,
  true,
  true,
  false,
  true,
  null,
  'Withdrawals are temporarily on hold pending KYC and regulatory payout compliance activation. Eligible wallet rewards remain safely recorded.',
  50000
)
on conflict (id) do nothing;

alter table public.referral_settings enable row level security;
revoke all on table public.referral_settings from public, anon, authenticated;
grant all on table public.referral_settings to service_role;

-- ----------------------------------------------------------------------------
-- 3. Referral Coupons (Decision 1, 2, 3)
-- ----------------------------------------------------------------------------
create table if not exists public.referral_coupons (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  code text not null,
  discount_paise bigint not null,
  reward_paise bigint not null,
  is_active boolean not null default true,
  admin_disabled boolean not null default false,
  disable_reason text,
  disabled_by uuid references auth.users(id) on delete set null,
  disabled_at timestamptz,
  redemptions_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint referral_coupons_code_key unique (code),
  constraint referral_coupons_code_format_check check (
    code = upper(code)
    and char_length(code) between 4 and 20
    and code ~ '^[A-Z0-9]+$'
    and code not in ('FREE', 'ADMIN', 'SUPPORT', 'REFUND', 'TEST', 'SYSTEM', 'GOVT', 'MOCKTEST', 'PAYMENT')
  ),
  constraint referral_coupons_amounts_check check (
    discount_paise >= 0
    and reward_paise >= 0
    and (discount_paise + reward_paise) > 0
  ),
  constraint referral_coupons_redemptions_count_check check (redemptions_count >= 0),
  constraint referral_coupons_disable_reason_check check (
    disable_reason is null or char_length(btrim(disable_reason)) <= 500
  )
);

-- Baseline enforcement: at most one active non-admin-disabled coupon per user
create unique index if not exists referral_coupons_one_active_per_owner_uidx
  on public.referral_coupons (owner_user_id)
  where is_active = true and admin_disabled = false;

create index if not exists referral_coupons_owner_created_idx
  on public.referral_coupons (owner_user_id, created_at desc);

alter table public.referral_coupons enable row level security;
revoke all on table public.referral_coupons from public, anon, authenticated;
grant all on table public.referral_coupons to service_role;

-- ----------------------------------------------------------------------------
-- 4. Referral Attributions (Links payment_orders to coupon + reward snapshot)
-- ----------------------------------------------------------------------------
create table if not exists public.referral_attributions (
  id uuid primary key default gen_random_uuid(),
  payment_order_id uuid not null references public.payment_orders(id) on delete restrict,
  coupon_id uuid not null references public.referral_coupons(id) on delete restrict,
  referrer_user_id uuid not null references auth.users(id) on delete restrict,
  referred_user_id uuid not null references auth.users(id) on delete restrict,
  plan_id uuid not null references public.plans(id) on delete restrict,
  original_amount_paise bigint not null,
  discount_paise bigint not null,
  final_amount_paise bigint not null,
  reward_paise bigint not null,
  reward_pool_snapshot_paise bigint not null,
  status text not null default 'reserved',
  reserved_at timestamptz not null default now(),
  applied_at timestamptz,
  released_at timestamptz,
  reversed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint referral_attributions_order_key unique (payment_order_id),
  constraint referral_attributions_no_self_referral_check check (referrer_user_id <> referred_user_id),
  constraint referral_attributions_amounts_check check (
    original_amount_paise > 0
    and discount_paise >= 0
    and reward_paise >= 0
    and final_amount_paise > 0
    and final_amount_paise = (original_amount_paise - discount_paise)
    and (discount_paise + reward_paise) <= reward_pool_snapshot_paise
  ),
  constraint referral_attributions_status_check check (
    status in ('reserved', 'applied', 'released', 'reversed', 'admin_review')
  )
);

create unique index if not exists referral_attributions_one_applied_buyer_uidx
  on public.referral_attributions (referred_user_id)
  where status = 'applied';

create unique index if not exists referral_attributions_one_reserved_buyer_uidx
  on public.referral_attributions (referred_user_id)
  where status = 'reserved';

create index if not exists referral_attributions_referrer_idx
  on public.referral_attributions (referrer_user_id, created_at desc);

create index if not exists referral_attributions_coupon_status_idx
  on public.referral_attributions (coupon_id, status);

alter table public.referral_attributions enable row level security;
revoke all on table public.referral_attributions from public, anon, authenticated;
grant all on table public.referral_attributions to service_role;

-- ----------------------------------------------------------------------------
-- 5. Referral Rewards Settlement Records (Decision 4)
-- ----------------------------------------------------------------------------
create table if not exists public.referral_rewards (
  id uuid primary key default gen_random_uuid(),
  attribution_id uuid not null references public.referral_attributions(id) on delete restrict,
  payment_order_id uuid not null references public.payment_orders(id) on delete restrict,
  coupon_id uuid not null references public.referral_coupons(id) on delete restrict,
  referrer_user_id uuid not null references auth.users(id) on delete restrict,
  referred_user_id uuid not null references auth.users(id) on delete restrict,
  gross_reward_paise bigint not null,
  clawback_offset_paise bigint not null default 0,
  net_credited_paise bigint not null,
  status text not null default 'pending',
  credited_at timestamptz not null default now(),
  available_after timestamptz,
  available_at timestamptz,
  reversed_at timestamptz,
  reversal_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint referral_rewards_attribution_key unique (attribution_id),
  constraint referral_rewards_order_key unique (payment_order_id),
  constraint referral_rewards_amounts_check check (
    gross_reward_paise >= 0
    and clawback_offset_paise >= 0
    and net_credited_paise >= 0
    and (
      (status in ('pending', 'admin_review') and available_at is null and clawback_offset_paise = 0 and net_credited_paise = 0)
      or net_credited_paise = (gross_reward_paise - clawback_offset_paise)
    )
  ),
  constraint referral_rewards_status_check check (
    status in ('pending', 'credited', 'reversed', 'cancelled', 'admin_review')
  )
);

create index if not exists referral_rewards_referrer_created_idx
  on public.referral_rewards (referrer_user_id, created_at desc);

alter table public.referral_rewards enable row level security;
revoke all on table public.referral_rewards from public, anon, authenticated;
grant all on table public.referral_rewards to service_role;

-- ----------------------------------------------------------------------------
-- 6. Wallet Accounts & Immutable Append-Only Ledger (Decision 4)
-- ----------------------------------------------------------------------------
create table if not exists public.wallet_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  available_balance_paise bigint not null default 0,
  pending_balance_paise bigint not null default 0,
  lifetime_earned_paise bigint not null default 0,
  lifetime_reversed_paise bigint not null default 0,
  withdrawn_total_paise bigint not null default 0,
  clawback_deficit_paise bigint not null default 0,
  is_frozen boolean not null default false,
  freeze_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint wallet_accounts_non_negative_check check (
    available_balance_paise >= 0
    and pending_balance_paise >= 0
    and lifetime_earned_paise >= 0
    and lifetime_reversed_paise >= 0
    and withdrawn_total_paise >= 0
    and clawback_deficit_paise >= 0
  ),
  constraint wallet_accounts_freeze_reason_check check (
    freeze_reason is null or char_length(btrim(freeze_reason)) <= 500
  )
);

alter table public.wallet_accounts enable row level security;
revoke all on table public.wallet_accounts from public, anon, authenticated;
grant all on table public.wallet_accounts to service_role;

create table if not exists public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_type text not null,
  direction text not null,
  amount_paise bigint not null,
  deficit_delta_paise bigint not null default 0,
  pending_delta_paise bigint not null default 0,
  balance_after_paise bigint not null,
  pending_balance_after_paise bigint not null default 0,
  deficit_after_paise bigint not null,
  reference_type text not null,
  reference_id uuid,
  idempotency_key text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint wallet_transactions_idempotency_key_uq unique (idempotency_key),
  constraint wallet_transactions_entry_type_check check (
    entry_type in (
      'reward_credit',
      'reward_release',
      'reward_reversal',
      'withdrawal_hold',
      'withdrawal_release',
      'withdrawal_paid',
      'admin_adjustment'
    )
  ),
  constraint wallet_transactions_direction_check check (direction in ('credit', 'debit')),
  constraint wallet_transactions_impact_check check (
    amount_paise >= 0
    and (amount_paise > 0 or deficit_delta_paise <> 0 or pending_delta_paise <> 0)
  ),
  constraint wallet_transactions_after_state_check check (
    balance_after_paise >= 0 and pending_balance_after_paise >= 0 and deficit_after_paise >= 0
  ),
  constraint wallet_transactions_metadata_object_check check (jsonb_typeof(metadata) = 'object')
);

create index if not exists wallet_transactions_user_created_idx
  on public.wallet_transactions (user_id, created_at desc, id desc);

alter table public.wallet_transactions enable row level security;
revoke all on table public.wallet_transactions from public, anon, authenticated;
grant select, insert on table public.wallet_transactions to service_role;

create or replace function public.prevent_wallet_transaction_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  raise exception 'wallet_transactions is append-only and cannot be modified or deleted';
end;
$function$;

revoke all on function public.prevent_wallet_transaction_mutation() from public, anon, authenticated;
grant execute on function public.prevent_wallet_transaction_mutation() to service_role;

drop trigger if exists wallet_transactions_immutable_trg on public.wallet_transactions;
create trigger wallet_transactions_immutable_trg
  before update or delete on public.wallet_transactions
  for each row
  execute function public.prevent_wallet_transaction_mutation();

-- ----------------------------------------------------------------------------
-- 7. Withdrawal Requests (Compliance-Hold Enforced — Requirement 5)
-- ----------------------------------------------------------------------------
create table if not exists public.withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  amount_paise bigint not null,
  status text not null default 'hold_kyc_pending',
  hold_reason text,
  admin_notes text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint withdrawal_requests_amount_check check (amount_paise > 0),
  constraint withdrawal_requests_status_check check (
    status in (
      'hold_kyc_pending',
      'requested',
      'under_review',
      'approved',
      'processing',
      'paid',
      'rejected',
      'cancelled'
    )
  )
);

create index if not exists withdrawal_requests_user_created_idx
  on public.withdrawal_requests (user_id, created_at desc);

create index if not exists withdrawal_requests_status_created_idx
  on public.withdrawal_requests (status, created_at desc);

alter table public.withdrawal_requests enable row level security;
revoke all on table public.withdrawal_requests from public, anon, authenticated;
grant all on table public.withdrawal_requests to service_role;

-- ----------------------------------------------------------------------------
-- 8. Core Helper & Transactional RPCs (service_role only)
-- ----------------------------------------------------------------------------

-- Active eligible Premium subscription check (active paid sub + paid non-tip order + active premium entitlement)
create or replace function public.is_user_eligible_premium_referrer(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select
    p_user_id is not null
    and exists (
      select 1
      from public.subscriptions s
      join public.plans p on p.id = s.plan_id
      where s.user_id = p_user_id
        and s.status = 'active'
        and p.code in ('starter', 'plus', 'pro', 'monthly', 'yearly')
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
$function$;

revoke all on function public.is_user_eligible_premium_referrer(uuid) from public, anon, authenticated;
grant execute on function public.is_user_eligible_premium_referrer(uuid) to service_role;

-- Create custom alphanumeric coupon (Decision 1, 2, 3)
create or replace function public.create_referral_coupon(
  p_user_id uuid,
  p_code text,
  p_discount_paise bigint,
  p_reward_paise bigint
)
returns public.referral_coupons
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_settings public.referral_settings%rowtype;
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_active_count integer;
  v_coupon public.referral_coupons%rowtype;
begin
  if p_user_id is null then
    raise exception 'Authenticated user required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('referral_coupon_owner:' || p_user_id::text, 0));

  select * into v_settings from public.referral_settings where id = 1 for share;
  if v_settings.id is null or v_settings.referrals_enabled is distinct from true then
    raise exception 'Referral coupon creation is currently disabled';
  end if;

  if not public.is_user_eligible_premium_referrer(p_user_id) then
    raise exception 'An active Premium subscription is required to create a referral coupon';
  end if;

  if v_code !~ '^[A-Z0-9]{4,20}$'
     or v_code in ('FREE', 'ADMIN', 'SUPPORT', 'REFUND', 'TEST', 'SYSTEM', 'GOVT', 'MOCKTEST', 'PAYMENT') then
    raise exception 'Coupon code must be 4-20 alphanumeric characters and not a reserved keyword';
  end if;

  if p_discount_paise is null or p_reward_paise is null
     or p_discount_paise < 0 or p_reward_paise < 0
     or (p_discount_paise + p_reward_paise) <= 0 then
    raise exception 'Invalid coupon discount and reward split';
  end if;

  if p_discount_paise > v_settings.max_discount_paise then
    raise exception 'Discount exceeds maximum allowed limit';
  end if;

  if p_reward_paise > v_settings.max_reward_paise then
    raise exception 'Referrer reward exceeds maximum allowed limit';
  end if;

  if (p_discount_paise + p_reward_paise) > v_settings.reward_pool_paise then
    raise exception 'Combined discount and reward exceeds configured reward pool';
  end if;

  select count(*)
    into v_active_count
  from public.referral_coupons rc
  where rc.owner_user_id = p_user_id
    and rc.is_active = true
    and rc.admin_disabled = false;

  if v_active_count >= v_settings.max_active_coupons_per_user then
    raise exception 'Maximum active referral coupon limit reached';
  end if;

  insert into public.referral_coupons (
    owner_user_id, code, discount_paise, reward_paise, is_active, admin_disabled
  )
  values (
    p_user_id, v_code, p_discount_paise, p_reward_paise, true, false
  )
  returning * into v_coupon;

  return v_coupon;
end;
$function$;

revoke all on function public.create_referral_coupon(uuid, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.create_referral_coupon(uuid, text, bigint, bigint) to service_role;

-- Update coupon split or pause/reactivate own coupon (Decision 1, 2, 3)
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
as $function$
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
    if not public.is_user_eligible_premium_referrer(p_user_id) then
      raise exception 'An active Premium subscription is required to activate or configure a coupon';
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
    if not public.is_user_eligible_premium_referrer(p_user_id) then
      raise exception 'An active Premium subscription is required to update coupon split';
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
$function$;

revoke all on function public.update_own_referral_coupon(uuid, uuid, boolean, bigint, bigint) from public, anon, authenticated;
grant execute on function public.update_own_referral_coupon(uuid, uuid, boolean, bigint, bigint) to service_role;

-- Checkout pricing preview / validation (independent NULL/active checks)
create or replace function public.validate_referral_coupon_for_checkout(
  p_user_id uuid,
  p_plan_id uuid,
  p_coupon_code text,
  p_purchase_type text default 'purchase'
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
set search_path = public, pg_temp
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

  if p_user_id is not null and v_settings.first_paid_purchase_only is true then
    if exists (
      select 1 from public.payment_orders po
      where po.user_id = p_user_id
        and lower(po.status) = 'paid'
        and coalesce(po.metadata->>'purpose', 'subscription') <> 'tip'
    ) or exists (
      select 1 from public.subscriptions s
      where s.user_id = p_user_id
        and s.status in ('active', 'cancelled', 'expired')
    ) or exists (
      select 1 from public.referral_attributions ra
      where ra.referred_user_id = p_user_id
        and ra.status = 'applied'
    ) then
      return query select false, 'Referral coupons apply only to your first paid subscription purchase.', null::uuid, null::text, null::uuid, v_original_paise, 0::bigint, v_original_paise, 0::bigint, v_plan.currency;
      return;
    end if;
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

-- Atomic subscription purchase creation with optional referral coupon reservation
create or replace function public.create_subscription_purchase_with_referral(
  p_user_id uuid,
  p_plan_id uuid,
  p_provider text,
  p_coupon_code text default null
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
set search_path = public, pg_temp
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

    if v_settings.first_paid_purchase_only is true and (
      exists (
        select 1 from public.payment_orders po
        where po.user_id = p_user_id
          and lower(po.status) = 'paid'
          and coalesce(po.metadata->>'purpose', 'subscription') <> 'tip'
      )
      or exists (
        select 1 from public.subscriptions s
        where s.user_id = p_user_id
          and s.status in ('active', 'cancelled', 'expired')
      )
      or exists (
        select 1 from public.referral_attributions ra
        where ra.referred_user_id = p_user_id
          and ra.status = 'applied'
      )
    ) then
      raise exception 'referral coupons apply only to first paid subscription purchases';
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

  -- Release any open reservation held by this buyer and cancel its pending order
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

-- Idempotent reward settlement (strictly requires status = 'reserved' + paid order)
-- Credits full gross reward into pending_balance_paise pending review hold period.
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

  -- Record the full reward as pending. Clawback offsets are applied only
  -- when the reward becomes available, not while the refund-review hold runs.
  update public.wallet_accounts
     set pending_balance_paise = pending_balance_paise + v_attr.reward_paise,
         lifetime_earned_paise = lifetime_earned_paise + v_attr.reward_paise,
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
    available_after
  )
  values (
    v_attr.id,
    v_attr.payment_order_id,
    v_attr.coupon_id,
    v_attr.referrer_user_id,
    v_attr.referred_user_id,
    v_attr.reward_paise,
    0,
    0,
    case when v_attr.reward_paise = 0 then 'credited' else 'pending' end,
    case
      when v_attr.reward_paise = 0 then now()
      when v_settings.reward_hold_days is not null
        then now() + make_interval(days => v_settings.reward_hold_days)
      else null
    end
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
      balance_after_paise,
      pending_balance_after_paise,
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
      0,
      0,
      v_attr.reward_paise,
      v_wallet.available_balance_paise,
      v_wallet.pending_balance_paise,
      v_wallet.clawback_deficit_paise,
      'referral_reward',
      v_reward_id,
      'reward_pending:' || p_payment_order_id::text,
      jsonb_build_object(
        'payment_order_id', p_payment_order_id,
        'coupon_id', v_attr.coupon_id,
        'gross_reward_paise', v_attr.reward_paise,
        'state', 'pending'
      )
    )
    on conflict (idempotency_key) do nothing;
  end if;

  return query select
    true,
    v_reward_id,
    v_attr.referrer_user_id,
    v_attr.reward_paise,
    0::bigint,
    0::bigint;
end;
$function$;

revoke all on function public.credit_referral_reward_for_paid_order(uuid) from public, anon, authenticated;
grant execute on function public.credit_referral_reward_for_paid_order(uuid) to service_role;

-- Release reserved coupon attribution when payment fails or is cancelled
create or replace function public.release_referral_attribution_for_order(p_payment_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_updated integer;
begin
  if p_payment_order_id is null then
    return false;
  end if;

  update public.referral_attributions
     set status = 'released',
         released_at = now(),
         updated_at = now()
   where payment_order_id = p_payment_order_id
     and status = 'reserved';

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$function$;

revoke all on function public.release_referral_attribution_for_order(uuid) from public, anon, authenticated;
grant execute on function public.release_referral_attribution_for_order(uuid) to service_role;

-- Atomic refund clawback & immutable ledger debit (handles pending reversals and released clawbacks)
create or replace function public.reverse_referral_reward_for_order(
  p_payment_order_id uuid,
  p_reason text default 'payment_refunded'
)
returns table(
  reversed boolean,
  reward_id uuid,
  referrer_user_id uuid,
  recovered_paise bigint,
  deficit_added_paise bigint
)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_reward public.referral_rewards%rowtype;
  v_wallet public.wallet_accounts%rowtype;
  v_recoverable bigint := 0;
  v_deficit_added bigint := 0;
  v_was_pending boolean := false;
begin
  if p_payment_order_id is null then
    return;
  end if;

  select * into v_reward
  from public.referral_rewards
  where payment_order_id = p_payment_order_id
  for update;

  if v_reward.id is null then
    update public.referral_attributions
       set status = 'released',
           released_at = coalesce(released_at, now()),
           updated_at = now()
     where payment_order_id = p_payment_order_id
       and status = 'reserved';
    return;
  end if;

  if v_reward.status in ('reversed', 'cancelled') then
    return query select false, v_reward.id, v_reward.referrer_user_id, 0::bigint, 0::bigint;
    return;
  end if;

  v_was_pending := v_reward.available_at is null;

  insert into public.wallet_accounts (user_id)
  values (v_reward.referrer_user_id)
  on conflict (user_id) do nothing;

  select * into v_wallet
  from public.wallet_accounts
  where user_id = v_reward.referrer_user_id
  for update;

  if v_was_pending then
    if v_wallet.pending_balance_paise < v_reward.gross_reward_paise then
      raise exception 'Pending wallet balance is inconsistent with referral reward ledger';
    end if;

    update public.wallet_accounts
       set pending_balance_paise = pending_balance_paise - v_reward.gross_reward_paise,
           lifetime_reversed_paise = lifetime_reversed_paise + v_reward.gross_reward_paise,
           updated_at = now()
     where user_id = v_reward.referrer_user_id
     returning * into v_wallet;

    v_recoverable := 0;
    v_deficit_added := 0;
  else
    v_recoverable := least(v_wallet.available_balance_paise, v_reward.gross_reward_paise);
    -- Restores any earlier deficit offset as well as any unrecoverable cash amount.
    v_deficit_added := v_reward.gross_reward_paise - v_recoverable;

    update public.wallet_accounts
       set available_balance_paise = available_balance_paise - v_recoverable,
           lifetime_reversed_paise = lifetime_reversed_paise + v_reward.gross_reward_paise,
           clawback_deficit_paise = clawback_deficit_paise + v_deficit_added,
           updated_at = now()
     where user_id = v_reward.referrer_user_id
     returning * into v_wallet;
  end if;

  update public.referral_rewards
     set status = 'reversed',
         net_credited_paise = case when v_was_pending then gross_reward_paise else net_credited_paise end,
         reversed_at = now(),
         reversal_reason = left(coalesce(nullif(btrim(p_reason), ''), 'payment_refunded'), 500),
         updated_at = now()
   where id = v_reward.id;

  update public.referral_attributions
     set status = 'reversed',
         reversed_at = now(),
         updated_at = now()
   where id = v_reward.attribution_id;

  if v_reward.gross_reward_paise > 0 then
    insert into public.wallet_transactions (
      user_id,
      entry_type,
      direction,
      amount_paise,
      deficit_delta_paise,
      pending_delta_paise,
      balance_after_paise,
      pending_balance_after_paise,
      deficit_after_paise,
      reference_type,
      reference_id,
      idempotency_key,
      metadata
    )
    values (
      v_reward.referrer_user_id,
      'reward_reversal',
      'debit',
      v_recoverable,
      v_deficit_added,
      case when v_was_pending then -v_reward.gross_reward_paise else 0 end,
      v_wallet.available_balance_paise,
      v_wallet.pending_balance_paise,
      v_wallet.clawback_deficit_paise,
      'referral_reward',
      v_reward.id,
      'reward_reversal:' || p_payment_order_id::text,
      jsonb_build_object(
        'payment_order_id', p_payment_order_id,
        'gross_reward_paise', v_reward.gross_reward_paise,
        'prior_clawback_offset_paise', v_reward.clawback_offset_paise,
        'net_credited_paise', v_reward.net_credited_paise,
        'recovered_paise', v_recoverable,
        'deficit_added_paise', v_deficit_added,
        'was_pending', v_was_pending,
        'reason', coalesce(nullif(btrim(p_reason), ''), 'payment_refunded')
      )
    )
    on conflict (idempotency_key) do nothing;
  end if;

  return query select true, v_reward.id, v_reward.referrer_user_id, v_recoverable, v_deficit_added;
end;
$function$;

revoke all on function public.reverse_referral_reward_for_order(uuid, text) from public, anon, authenticated;
grant execute on function public.reverse_referral_reward_for_order(uuid, text) to service_role;

-- Atomic refund handler for paid orders (skips tips, safely updates subscription/entitlements & reverses reward)
create or replace function public.process_refunded_subscription_order(
  p_payment_order_id uuid,
  p_reason text default 'razorpay_refund'
)
returns table(
  order_refunded boolean,
  reward_reversed boolean,
  referrer_user_id uuid,
  recovered_paise bigint,
  deficit_added_paise bigint
)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_order public.payment_orders%rowtype;
  v_rev record;
begin
  if p_payment_order_id is null then
    raise exception 'payment order id required';
  end if;

  select * into v_order from public.payment_orders where id = p_payment_order_id for update;
  if v_order.id is null then
    raise exception 'payment order not found';
  end if;

  if v_order.status = 'paid' then
    perform public.transition_payment_order_status(v_order.id, 'refunded', null);
  elsif v_order.status <> 'refunded' then
    raise exception 'only paid orders can be marked refunded';
  end if;

  if coalesce(v_order.metadata->>'purpose', 'subscription') = 'tip' then
    return query select true, false, null::uuid, 0::bigint, 0::bigint;
    return;
  end if;

  if v_order.subscription_id is not null then
    update public.subscriptions
       set status = 'cancelled',
           start_date = coalesce(start_date, now()),
           end_date = greatest(
             coalesce(end_date, now() + interval '1 second'),
             coalesce(start_date, now()) + interval '1 second'
           ),
           updated_at = now()
     where id = v_order.subscription_id
       and status = 'active';

    if not exists (
      select 1
      from public.subscriptions s
      where s.user_id = v_order.user_id
        and s.id <> v_order.subscription_id
        and s.status = 'active'
        and (s.end_date is null or s.end_date > now())
    ) then
      update public.user_entitlements
         set status = 'revoked',
             updated_at = now()
       where user_id = v_order.user_id
         and entitlement_type = 'premium'
         and status = 'active';
    end if;
  end if;

  select * into v_rev
  from public.reverse_referral_reward_for_order(v_order.id, p_reason);

  return query select
    true,
    coalesce(v_rev.reversed, false),
    v_rev.referrer_user_id,
    coalesce(v_rev.recovered_paise, 0::bigint),
    coalesce(v_rev.deficit_added_paise, 0::bigint);
end;
$function$;

revoke all on function public.process_refunded_subscription_order(uuid, text) from public, anon, authenticated;
grant execute on function public.process_refunded_subscription_order(uuid, text) to service_role;

-- Admin Governance RPCs (Audit-logged in public.admin_audit_logs)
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
returns public.referral_settings
language plpgsql
security definer
set search_path = public, pg_temp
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
         first_paid_purchase_only = coalesce(p_first_paid_purchase_only, v_before.first_paid_purchase_only),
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
      'kyc_hold_active', v_after.kyc_hold_active,
      'withdrawals_enabled', v_after.withdrawals_enabled
    )
  );

  return v_after;
end;
$function$;

revoke all on function public.admin_update_referral_settings(
  uuid, boolean, bigint, bigint, bigint, bigint, integer, boolean, boolean, boolean, boolean, text, bigint
) from public, anon, authenticated;
grant execute on function public.admin_update_referral_settings(
  uuid, boolean, bigint, bigint, bigint, bigint, integer, boolean, boolean, boolean, boolean, text, bigint
) to service_role;

create or replace function public.admin_toggle_referral_coupon(
  p_actor_id uuid,
  p_coupon_id uuid,
  p_admin_disabled boolean,
  p_reason text default null
)
returns public.referral_coupons
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_coupon public.referral_coupons%rowtype;
begin
  if not public.has_admin_permission(p_actor_id, 'referrals.manage') then
    raise exception 'Referral management permission required';
  end if;

  if p_coupon_id is null or p_admin_disabled is null then
    raise exception 'Coupon ID and disabled state are required';
  end if;

  select * into v_coupon from public.referral_coupons where id = p_coupon_id for update;
  if v_coupon.id is null then
    raise exception 'Referral coupon not found';
  end if;

  update public.referral_coupons
     set admin_disabled = p_admin_disabled,
         is_active = case when p_admin_disabled then false else is_active end,
         disable_reason = case when p_admin_disabled then nullif(btrim(coalesce(p_reason, '')), '') else null end,
         disabled_by = case when p_admin_disabled then p_actor_id else null end,
         disabled_at = case when p_admin_disabled then now() else null end,
         updated_at = now()
   where id = p_coupon_id
   returning * into v_coupon;

  insert into public.admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
  values (
    p_actor_id,
    case when p_admin_disabled then 'referral_coupon.disabled' else 'referral_coupon.enabled' end,
    'referral_coupon',
    v_coupon.id,
    jsonb_build_object(
      'code', v_coupon.code,
      'owner_user_id', v_coupon.owner_user_id,
      'reason', p_reason
    )
  );

  return v_coupon;
end;
$function$;

revoke all on function public.admin_toggle_referral_coupon(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_toggle_referral_coupon(uuid, uuid, boolean, text) to service_role;

create or replace function public.admin_toggle_wallet_freeze(
  p_actor_id uuid,
  p_user_id uuid,
  p_is_frozen boolean,
  p_reason text default null
)
returns public.wallet_accounts
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_wallet public.wallet_accounts%rowtype;
begin
  if not public.has_admin_permission(p_actor_id, 'referrals.manage') then
    raise exception 'Referral management permission required';
  end if;

  if p_user_id is null or p_is_frozen is null then
    raise exception 'Target user ID and freeze state are required';
  end if;

  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'Target user does not exist';
  end if;

  insert into public.wallet_accounts (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  update public.wallet_accounts
     set is_frozen = p_is_frozen,
         freeze_reason = case when p_is_frozen then nullif(btrim(coalesce(p_reason, '')), '') else null end,
         updated_at = now()
   where user_id = p_user_id
   returning * into v_wallet;

  insert into public.admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
  values (
    p_actor_id,
    case when p_is_frozen then 'wallet.frozen' else 'wallet.unfrozen' end,
    'wallet_account',
    p_user_id,
    jsonb_build_object('reason', p_reason)
  );

  return v_wallet;
end;
$function$;

revoke all on function public.admin_toggle_wallet_freeze(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_toggle_wallet_freeze(uuid, uuid, boolean, text) to service_role;

-- ----------------------------------------------------------------------------
-- Tracked Migration Drift Reconciliation: Tiered Plans ('starter','plus','pro')
-- Preserves legacy ('monthly','yearly') activation compatibility.
-- ----------------------------------------------------------------------------
create or replace function public.transition_subscription_lifecycle(
  p_subscription_id uuid,
  p_target_status text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_status text;
  v_user_id uuid;
  v_plan_code text;
  v_start_date timestamptz;
  v_end_date timestamptz;
begin
  if p_target_status not in ('active', 'cancelled', 'expired') then
    raise exception 'unsupported subscription lifecycle status';
  end if;

  select s.status, s.user_id, p.code, s.start_date, s.end_date
    into v_status, v_user_id, v_plan_code, v_start_date, v_end_date
  from public.subscriptions s
  join public.plans p on p.id = s.plan_id
  where s.id = p_subscription_id
  for update;

  if v_status is null then
    raise exception 'subscription not found';
  end if;

  if v_status = p_target_status then
    return;
  end if;

  if v_status = 'pending' and p_target_status = 'active' then
    if v_plan_code not in ('starter', 'plus', 'pro', 'monthly', 'yearly') then
      raise exception 'only paid plans can become active subscriptions';
    end if;
    if v_start_date is null or v_end_date is null or v_end_date <= now() then
      raise exception 'active subscription requires a valid current date range';
    end if;

    update public.subscriptions
       set status = 'active', updated_at = now()
     where id = p_subscription_id;

    perform public.sync_premium_entitlement_from_active_subscription(p_subscription_id);
    return;
  end if;

  if v_status = 'pending' and p_target_status = 'cancelled' then
    update public.subscriptions
       set status = 'cancelled',
           start_date = coalesce(start_date, now() - interval '1 second'),
           end_date = greatest(
             coalesce(end_date, now()),
             coalesce(start_date, now() - interval '1 second') + interval '1 second'
           ),
           updated_at = now()
     where id = p_subscription_id;
    return;
  end if;

  if v_status = 'active' and p_target_status = 'expired' then
    if v_end_date is null or v_end_date > now() then
      raise exception 'subscription cannot expire before its end date';
    end if;

    update public.subscriptions
       set status = 'expired', updated_at = now()
     where id = p_subscription_id;

    update public.user_entitlements
       set status = 'expired', updated_at = now()
     where user_id = v_user_id
       and entitlement_type = 'premium'
       and status = 'active'
       and expires_at is not null
       and expires_at <= now();
    return;
  end if;

  if v_status = 'active' and p_target_status = 'cancelled' then
    update public.subscriptions
       set status = 'cancelled',
           start_date = coalesce(start_date, now() - interval '1 second'),
           end_date = greatest(
             coalesce(end_date, now()),
             coalesce(start_date, now() - interval '1 second') + interval '1 second'
           ),
           updated_at = now()
     where id = p_subscription_id;

    update public.user_entitlements
       set status = 'revoked', updated_at = now()
     where user_id = v_user_id
       and entitlement_type = 'premium'
       and status = 'active';
    return;
  end if;

  raise exception 'invalid subscription lifecycle transition: % -> %', v_status, p_target_status;
end;
$function$;

revoke all on function public.transition_subscription_lifecycle(uuid, text) from public, anon, authenticated;
grant execute on function public.transition_subscription_lifecycle(uuid, text) to service_role;

create or replace function public.create_subscription_purchase(
  p_user_id uuid,
  p_plan_id uuid,
  p_provider text
)
returns table(
  order_id uuid,
  subscription_id uuid,
  amount numeric,
  currency text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_plan_code text;
  v_plan_amount numeric;
  v_plan_currency text;
  v_existing_order_id uuid;
  v_existing_subscription_id uuid;
  v_existing_amount numeric;
  v_existing_currency text;
  v_subscription_id uuid;
  v_order_id uuid;
begin
  if p_user_id is null or p_plan_id is null then
    raise exception 'user and plan are required';
  end if;

  if p_provider is null or btrim(p_provider) = '' then
    raise exception 'payment provider is required';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      p_user_id::text || ':' || lower(btrim(p_provider)) || ':' || p_plan_id::text,
      0
    )
  );

  select pl.code, pl.price, pl.currency
    into v_plan_code, v_plan_amount, v_plan_currency
  from public.plans pl
  where pl.id = p_plan_id
    and pl.is_active = true
  for share;

  if v_plan_code is null then
    raise exception 'active plan not found';
  end if;

  if v_plan_code not in ('starter', 'plus', 'pro') then
    raise exception 'only active tiered paid plans can be purchased';
  end if;

  select po.id, po.subscription_id, po.amount, po.currency
    into v_existing_order_id, v_existing_subscription_id, v_existing_amount, v_existing_currency
  from public.payment_orders po
  join public.subscriptions s on s.id = po.subscription_id
  where po.user_id = p_user_id
    and po.plan_id = p_plan_id
    and po.provider = btrim(p_provider)
    and po.status in ('created', 'pending')
    and s.user_id = p_user_id
    and s.plan_id = p_plan_id
    and s.status = 'pending'
  order by po.created_at desc
  limit 1
  for update of po, s;

  if v_existing_order_id is not null then
    return query
      select v_existing_order_id, v_existing_subscription_id, v_existing_amount, v_existing_currency;
    return;
  end if;

  insert into public.subscriptions (user_id, plan_id, status)
  values (p_user_id, p_plan_id, 'pending')
  returning id into v_subscription_id;

  insert into public.payment_orders (
    user_id, plan_id, subscription_id, provider,
    amount, currency, status, entitlement_type, metadata
  )
  values (
    p_user_id, p_plan_id, v_subscription_id, btrim(p_provider),
    v_plan_amount, v_plan_currency, 'pending', 'premium',
    jsonb_build_object('subscription_id', v_subscription_id, 'plan_code', v_plan_code)
  )
  returning id into v_order_id;

  return query select v_order_id, v_subscription_id, v_plan_amount, v_plan_currency;
end;
$function$;

revoke all on function public.create_subscription_purchase(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.create_subscription_purchase(uuid, uuid, text) to service_role;

-- ----------------------------------------------------------------------------
-- Partial-Refund / Late-Payment Explicit Admin Review & Withdrawal Governance
-- ----------------------------------------------------------------------------
create or replace function public.flag_referral_order_for_admin_review(
  p_payment_order_id uuid,
  p_reason text default 'manual_review_required'
)
returns table(
  flagged boolean,
  payment_order_id uuid,
  attribution_id uuid,
  reward_id uuid
)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_attr public.referral_attributions%rowtype;
  v_reward public.referral_rewards%rowtype;
  v_reason text := coalesce(nullif(btrim(p_reason), ''), 'manual_review_required');
  v_did_flag boolean := false;
begin
  if p_payment_order_id is null then
    raise exception 'payment order id required';
  end if;

  update public.payment_orders
     set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
           'referral_admin_review_required', true,
           'referral_admin_review_reason', v_reason,
           'referral_admin_review_flagged_at', now()
         ),
         updated_at = now()
   where id = p_payment_order_id;

  select * into v_attr
  from public.referral_attributions
  where public.referral_attributions.payment_order_id = p_payment_order_id
  for update;

  if v_attr.id is not null and v_attr.status in ('reserved', 'applied') then
    update public.referral_attributions
       set status = 'admin_review',
           updated_at = now()
     where id = v_attr.id;
    v_did_flag := true;
  end if;

  select * into v_reward
  from public.referral_rewards
  where public.referral_rewards.payment_order_id = p_payment_order_id
  for update;

  if v_reward.id is not null and v_reward.status in ('pending', 'credited') then
    update public.referral_rewards
       set status = 'admin_review',
           reversal_reason = v_reason,
           updated_at = now()
     where id = v_reward.id;
    v_did_flag := true;
  end if;

  return query select v_did_flag, p_payment_order_id, v_attr.id, v_reward.id;
end;
$function$;

revoke all on function public.flag_referral_order_for_admin_review(uuid, text) from public, anon, authenticated;
grant execute on function public.flag_referral_order_for_admin_review(uuid, text) to service_role;

create or replace function public.admin_review_withdrawal_request(
  p_actor_id uuid,
  p_withdrawal_id uuid,
  p_target_status text,
  p_review_note text default null
)
returns public.withdrawal_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_settings public.referral_settings%rowtype;
  v_req public.withdrawal_requests%rowtype;
  v_target text := lower(btrim(coalesce(p_target_status, '')));
  v_note text := nullif(btrim(coalesce(p_review_note, '')), '');
begin
  if not public.has_admin_permission(p_actor_id, 'referrals.manage') then
    raise exception 'Referral management permission required';
  end if;

  if p_withdrawal_id is null or v_target not in ('hold_kyc_pending', 'under_review', 'approved', 'rejected', 'processing', 'paid') then
    raise exception 'Invalid withdrawal review target status';
  end if;

  select * into v_settings from public.referral_settings where id = 1 for share;
  if v_target in ('processing', 'paid') and (
    coalesce(v_settings.withdrawals_enabled, false) = false
    or coalesce(v_settings.kyc_hold_active, true) = true
  ) then
    raise exception 'Real-money payouts are disabled while compliance hold or KYC hold is active';
  end if;

  select * into v_req
  from public.withdrawal_requests
  where id = p_withdrawal_id
  for update;

  if v_req.id is null then
    raise exception 'Withdrawal request not found';
  end if;

  if v_req.status in ('paid', 'rejected', 'cancelled') then
    raise exception 'Withdrawal request is already finalized';
  end if;

  update public.withdrawal_requests
     set status = v_target,
         admin_notes = coalesce(v_note, admin_notes),
         hold_reason = case
           when v_target = 'approved' and (
             coalesce(v_settings.withdrawals_enabled, false) = false
             or coalesce(v_settings.kyc_hold_active, true) = true
           ) then coalesce(v_settings.kyc_hold_reason, 'KYC and compliance payout hold active')
           else hold_reason
         end,
         reviewed_by = p_actor_id,
         reviewed_at = now(),
         updated_at = now()
   where id = p_withdrawal_id
   returning * into v_req;

  insert into public.admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
  values (
    p_actor_id,
    'withdrawal.reviewed',
    'withdrawal_request',
    p_withdrawal_id,
    jsonb_build_object('status', v_target, 'reviewNote', v_note)
  );

  return v_req;
end;
$function$;

revoke all on function public.admin_review_withdrawal_request(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_review_withdrawal_request(uuid, uuid, text, text) to service_role;

-- ----------------------------------------------------------------------------
-- Pending -> Available Reward Release & Super Admin Hold Period Policy
-- ----------------------------------------------------------------------------
create or replace function public.release_mature_referral_rewards(
  p_batch_size integer default 100
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_settings public.referral_settings%rowtype;
  v_candidate record;
  v_order public.payment_orders%rowtype;
  v_reward public.referral_rewards%rowtype;
  v_wallet public.wallet_accounts%rowtype;
  v_offset bigint;
  v_net bigint;
  v_released integer := 0;
  v_limit integer := greatest(1, least(coalesce(p_batch_size, 100), 500));
begin
  select * into v_settings from public.referral_settings where id = 1;
  if v_settings.id is null or v_settings.reward_hold_days is null then
    return 0;
  end if;

  for v_candidate in
    select rr.id as reward_id, rr.payment_order_id
    from public.referral_rewards rr
    where rr.status = 'pending'
      and coalesce(
        rr.available_after,
        rr.created_at + make_interval(days => v_settings.reward_hold_days)
      ) <= now()
    order by rr.created_at, rr.id
    limit v_limit
  loop
    -- Lock payment order first, matching the refund path's lock order.
    select * into v_order
    from public.payment_orders
    where id = v_candidate.payment_order_id
    for update skip locked;

    if not found then
      continue;
    end if;

    select * into v_reward
    from public.referral_rewards
    where id = v_candidate.reward_id
    for update;

    if not found or v_reward.status <> 'pending' then
      continue;
    end if;

    if lower(v_order.status) <> 'paid'
       or coalesce(v_order.metadata->>'referral_admin_review_required', 'false') = 'true'
       or coalesce(
         v_reward.available_after,
         v_reward.created_at + make_interval(days => v_settings.reward_hold_days)
       ) > now() then
      continue;
    end if;

    insert into public.wallet_accounts (user_id)
    values (v_reward.referrer_user_id)
    on conflict (user_id) do nothing;

    select * into v_wallet
    from public.wallet_accounts
    where user_id = v_reward.referrer_user_id
    for update;

    if v_wallet.pending_balance_paise < v_reward.gross_reward_paise then
      raise exception 'Pending wallet balance is inconsistent for reward %', v_reward.id;
    end if;

    v_offset := least(v_reward.gross_reward_paise, v_wallet.clawback_deficit_paise);
    v_net := v_reward.gross_reward_paise - v_offset;

    update public.wallet_accounts
       set pending_balance_paise = pending_balance_paise - v_reward.gross_reward_paise,
           available_balance_paise = available_balance_paise + v_net,
           clawback_deficit_paise = clawback_deficit_paise - v_offset,
           updated_at = now()
     where user_id = v_reward.referrer_user_id
     returning * into v_wallet;

    update public.referral_rewards
       set status = 'credited',
           clawback_offset_paise = v_offset,
           net_credited_paise = v_net,
           available_after = coalesce(
             available_after,
             created_at + make_interval(days => v_settings.reward_hold_days)
           ),
           available_at = now(),
           updated_at = now()
     where id = v_reward.id;

    if v_reward.gross_reward_paise > 0 then
      insert into public.wallet_transactions (
        user_id,
        entry_type,
        direction,
        amount_paise,
        deficit_delta_paise,
        pending_delta_paise,
        balance_after_paise,
        pending_balance_after_paise,
        deficit_after_paise,
        reference_type,
        reference_id,
        idempotency_key,
        metadata
      )
      values (
        v_reward.referrer_user_id,
        'reward_release',
        'credit',
        v_net,
        -v_offset,
        -v_reward.gross_reward_paise,
        v_wallet.available_balance_paise,
        v_wallet.pending_balance_paise,
        v_wallet.clawback_deficit_paise,
        'referral_reward',
        v_reward.id,
        'reward_release:' || v_reward.payment_order_id::text,
        jsonb_build_object(
          'payment_order_id', v_reward.payment_order_id,
          'gross_reward_paise', v_reward.gross_reward_paise,
          'clawback_offset_paise', v_offset,
          'net_credited_paise', v_net,
          'state', 'available'
        )
      )
      on conflict (idempotency_key) do nothing;

      if v_net > 0 then
        insert into public.notifications (
          recipient_user_id, category, notification_type, title, body, action_url, source_event_key, metadata
        )
        values (
          v_reward.referrer_user_id,
          'referrals',
          'reward_available',
          'Referral reward is available',
          'Your referral reward has completed its review period and is now available in your wallet.',
          '/dashboard/wallet',
          'referral_reward_available:' || v_reward.id::text,
          jsonb_build_object('reward_id', v_reward.id, 'amount_paise', v_net)
        )
        on conflict (recipient_user_id, source_event_key)
          where source_event_key is not null
          do nothing;
      end if;
    end if;

    v_released := v_released + 1;
  end loop;

  return v_released;
end;
$function$;

revoke all on function public.release_mature_referral_rewards(integer) from public, anon, authenticated;
grant execute on function public.release_mature_referral_rewards(integer) to service_role;

create or replace function public.admin_update_referral_reward_hold_days(
  p_actor_id uuid,
  p_reward_hold_days integer
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_before integer;
begin
  if not public.has_admin_permission(p_actor_id, 'settings.manage') then
    raise exception 'Super admin permission required to configure reward release policy';
  end if;

  if p_reward_hold_days is not null and p_reward_hold_days not between 1 and 90 then
    raise exception 'Reward hold period must be between 1 and 90 days, or NULL to keep rewards pending';
  end if;

  select reward_hold_days into v_before
  from public.referral_settings
  where id = 1
  for update;

  if not found then
    raise exception 'Referral configuration row not found';
  end if;

  update public.referral_settings
     set reward_hold_days = p_reward_hold_days,
         updated_at = now()
   where id = 1;

  -- Reset the maturity clock conservatively whenever policy changes.
  update public.referral_rewards
     set available_after = case
       when p_reward_hold_days is null then null
       else now() + make_interval(days => p_reward_hold_days)
     end,
     updated_at = now()
   where status = 'pending';

  insert into public.admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
  values (
    p_actor_id,
    'referral_reward_hold_policy.updated',
    'referral_settings',
    null,
    jsonb_build_object('previous_hold_days', v_before, 'next_hold_days', p_reward_hold_days)
  );

  return p_reward_hold_days;
end;
$function$;

revoke all on function public.admin_update_referral_reward_hold_days(uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_update_referral_reward_hold_days(uuid, integer) to service_role;

-- Schedule 15-minute mature reward release when pg_cron is active (no-op while reward_hold_days is NULL)
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron')
     and to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'release-mature-referral-rewards';

    perform cron.schedule(
      'release-mature-referral-rewards',
      '*/15 * * * *',
      'select public.release_mature_referral_rewards(250);'
    );
  end if;
end $$;
