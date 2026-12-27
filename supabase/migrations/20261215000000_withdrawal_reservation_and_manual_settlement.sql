-- ============================================================================
-- Referral & Wallet System — Phase 3/4 Preparation Migration (LOCAL / STAGED ONLY)
-- Adds withdrawal reservation accounting, cancellation release, verified manual
-- payout settlement idempotency, and audit logging while keeping compliance hold
-- (withdrawals_enabled = false, kyc_hold_active = true) intact.
--
-- IMPORTANT:
--   * Zero PII / payment destination columns (no UPI, bank account, IFSC, or KYC docs).
--   * Compliance hold remains enforced in both create and settle RPCs.
--   * Do NOT execute against Production until compliance sign-off.
-- ============================================================================

alter table public.wallet_accounts
  add column if not exists reserved_balance_paise bigint not null default 0;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'wallet_accounts_reserved_non_negative_check'
  ) then
    alter table public.wallet_accounts
      add constraint wallet_accounts_reserved_non_negative_check
      check (reserved_balance_paise >= 0);
  end if;
end $$;

alter table public.wallet_transactions
  add column if not exists pending_delta_paise bigint not null default 0,
  add column if not exists pending_balance_after_paise bigint not null default 0,
  add column if not exists reserved_delta_paise bigint not null default 0,
  add column if not exists reserved_balance_after_paise bigint not null default 0;

alter table public.wallet_transactions
  drop constraint if exists wallet_transactions_impact_check,
  add constraint wallet_transactions_impact_check check (
    amount_paise >= 0
    and (
      amount_paise > 0
      or deficit_delta_paise <> 0
      or pending_delta_paise <> 0
      or reserved_delta_paise <> 0
    )
  );

alter table public.wallet_transactions
  drop constraint if exists wallet_transactions_after_state_check,
  add constraint wallet_transactions_after_state_check check (
    balance_after_paise >= 0
    and pending_balance_after_paise >= 0
    and reserved_balance_after_paise >= 0
    and deficit_after_paise >= 0
  );

alter table public.withdrawal_requests
  add column if not exists payment_reference text,
  add column if not exists settled_by uuid references auth.users(id) on delete set null,
  add column if not exists settled_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancellation_reason text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'withdrawal_requests_settled_reference_check'
  ) then
    alter table public.withdrawal_requests
      add constraint withdrawal_requests_settled_reference_check check (
        status <> 'paid'
        or (
          payment_reference is not null
          and char_length(btrim(payment_reference)) between 6 and 120
        )
      );
  end if;
end $$;

create unique index if not exists withdrawal_requests_payment_ref_uidx
  on public.withdrawal_requests (lower(btrim(payment_reference)))
  where payment_reference is not null;

-- ----------------------------------------------------------------------------
-- 1. Student Withdrawal Request Preparation with Atomic Balance Reservation
--    Strictly gated behind withdrawals_enabled = true and kyc_hold_active = false.
-- ----------------------------------------------------------------------------
create or replace function public.create_withdrawal_request_with_reservation(
  p_user_id uuid,
  p_amount_paise bigint
)
returns public.withdrawal_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_settings public.referral_settings%rowtype;
  v_wallet public.wallet_accounts%rowtype;
  v_req public.withdrawal_requests%rowtype;
begin
  if p_user_id is null or p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'Valid user and positive withdrawal amount are required';
  end if;

  select * into v_settings from public.referral_settings where id = 1 for share;
  if v_settings.id is null
     or coalesce(v_settings.withdrawals_enabled, false) = false
     or coalesce(v_settings.kyc_hold_active, true) = true then
    raise exception 'Real-money withdrawals are disabled while compliance or KYC hold is active';
  end if;

  if p_amount_paise < v_settings.min_withdrawal_paise then
    raise exception 'Requested amount is below the minimum withdrawal threshold';
  end if;

  insert into public.wallet_accounts (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select * into v_wallet
  from public.wallet_accounts
  where user_id = p_user_id
  for update;

  if v_wallet.is_frozen then
    raise exception 'Wallet is currently frozen by an administrator';
  end if;

  if v_wallet.clawback_deficit_paise > 0 then
    raise exception 'Outstanding clawback deficit must be cleared before withdrawal';
  end if;

  if v_wallet.available_balance_paise < p_amount_paise then
    raise exception 'Insufficient available balance for this withdrawal request';
  end if;

  update public.wallet_accounts
     set available_balance_paise = available_balance_paise - p_amount_paise,
         reserved_balance_paise = reserved_balance_paise + p_amount_paise,
         updated_at = now()
   where user_id = p_user_id
   returning * into v_wallet;

  insert into public.withdrawal_requests (
    user_id,
    amount_paise,
    status
  )
  values (
    p_user_id,
    p_amount_paise,
    'requested'
  )
  returning * into v_req;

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
    p_user_id,
    'withdrawal_hold',
    'debit',
    p_amount_paise,
    0,
    0,
    p_amount_paise,
    v_wallet.available_balance_paise,
    v_wallet.pending_balance_paise,
    v_wallet.reserved_balance_paise,
    v_wallet.clawback_deficit_paise,
    'withdrawal_request',
    v_req.id,
    'withdrawal_hold:' || v_req.id::text,
    jsonb_build_object(
      'withdrawal_request_id', v_req.id,
      'reserved_amount_paise', p_amount_paise
    )
  );

  return v_req;
end;
$function$;

revoke all on function public.create_withdrawal_request_with_reservation(uuid, bigint) from public, anon, authenticated;
grant execute on function public.create_withdrawal_request_with_reservation(uuid, bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 2. Student Withdrawal Cancellation with Reservation Release
-- ----------------------------------------------------------------------------
create or replace function public.cancel_own_withdrawal_request(
  p_user_id uuid,
  p_withdrawal_id uuid,
  p_reason text default null
)
returns public.withdrawal_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_req public.withdrawal_requests%rowtype;
  v_wallet public.wallet_accounts%rowtype;
  v_has_hold boolean := false;
  v_clean_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_user_id is null or p_withdrawal_id is null then
    raise exception 'User and withdrawal ID are required';
  end if;

  select * into v_req
  from public.withdrawal_requests
  where id = p_withdrawal_id
    and user_id = p_user_id
  for update;

  if v_req.id is null then
    raise exception 'Withdrawal request not found';
  end if;

  if v_req.status in ('paid', 'rejected', 'cancelled', 'processing') then
    raise exception 'Withdrawal request cannot be cancelled in its current state';
  end if;

  select exists (
    select 1
    from public.wallet_transactions wt
    where wt.idempotency_key = 'withdrawal_hold:' || v_req.id::text
  )
  and not exists (
    select 1
    from public.wallet_transactions wt
    where wt.idempotency_key = 'withdrawal_release:' || v_req.id::text
  ) into v_has_hold;

  if v_has_hold then
    select * into v_wallet
    from public.wallet_accounts
    where user_id = p_user_id
    for update;

    if v_wallet.reserved_balance_paise < v_req.amount_paise then
      raise exception 'Reserved wallet balance is inconsistent for cancellation';
    end if;

    update public.wallet_accounts
       set reserved_balance_paise = reserved_balance_paise - v_req.amount_paise,
           available_balance_paise = available_balance_paise + v_req.amount_paise,
           updated_at = now()
     where user_id = p_user_id
     returning * into v_wallet;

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
      p_user_id,
      'withdrawal_release',
      'credit',
      v_req.amount_paise,
      0,
      0,
      -v_req.amount_paise,
      v_wallet.available_balance_paise,
      v_wallet.pending_balance_paise,
      v_wallet.reserved_balance_paise,
      v_wallet.clawback_deficit_paise,
      'withdrawal_request',
      v_req.id,
      'withdrawal_release:' || v_req.id::text,
      jsonb_build_object(
        'withdrawal_request_id', v_req.id,
        'released_amount_paise', v_req.amount_paise,
        'reason', coalesce(v_clean_reason, 'cancelled_by_student')
      )
    )
    on conflict (idempotency_key) do nothing;
  end if;

  update public.withdrawal_requests
     set status = 'cancelled',
         cancelled_at = now(),
         cancellation_reason = left(coalesce(v_clean_reason, 'Cancelled by student'), 500),
         updated_at = now()
   where id = v_req.id
   returning * into v_req;

  return v_req;
end;
$function$;

revoke all on function public.cancel_own_withdrawal_request(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.cancel_own_withdrawal_request(uuid, uuid, text) to service_role;

-- ----------------------------------------------------------------------------
-- 3. Update Admin Review to Release Reserved Balance When Rejected
-- ----------------------------------------------------------------------------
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
  v_wallet public.wallet_accounts%rowtype;
  v_has_hold boolean := false;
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

  if v_target = 'rejected' then
    select exists (
      select 1
      from public.wallet_transactions wt
      where wt.idempotency_key = 'withdrawal_hold:' || v_req.id::text
    )
    and not exists (
      select 1
      from public.wallet_transactions wt
      where wt.idempotency_key = 'withdrawal_release:' || v_req.id::text
    ) into v_has_hold;

    if v_has_hold then
      select * into v_wallet
      from public.wallet_accounts
      where user_id = v_req.user_id
      for update;

      if v_wallet.reserved_balance_paise < v_req.amount_paise then
        raise exception 'Reserved wallet balance is inconsistent for rejection release';
      end if;

      update public.wallet_accounts
         set reserved_balance_paise = reserved_balance_paise - v_req.amount_paise,
             available_balance_paise = available_balance_paise + v_req.amount_paise,
             updated_at = now()
       where user_id = v_req.user_id
       returning * into v_wallet;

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
        v_req.user_id,
        'withdrawal_release',
        'credit',
        v_req.amount_paise,
        0,
        0,
        -v_req.amount_paise,
        v_wallet.available_balance_paise,
        v_wallet.pending_balance_paise,
        v_wallet.reserved_balance_paise,
        v_wallet.clawback_deficit_paise,
        'withdrawal_request',
        v_req.id,
        'withdrawal_release:' || v_req.id::text,
        jsonb_build_object(
          'withdrawal_request_id', v_req.id,
          'released_amount_paise', v_req.amount_paise,
          'reason', coalesce(v_note, 'rejected_by_admin')
        )
      )
      on conflict (idempotency_key) do nothing;
    end if;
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
-- 4. Verified Manual Settlement ("Mark as Paid & Settle")
--    * Enforces payments.manage AND referrals.manage
--    * Enforces compliance lock (withdrawals_enabled = true AND kyc_hold_active = false)
--    * Requires non-empty unique payment_reference (6..120 chars)
--    * Prevents concurrent/double settlement & double deduction
-- ----------------------------------------------------------------------------
create or replace function public.admin_settle_withdrawal_request(
  p_actor_id uuid,
  p_withdrawal_id uuid,
  p_payment_reference text,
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
  v_wallet public.wallet_accounts%rowtype;
  v_ref text := btrim(coalesce(p_payment_reference, ''));
  v_note text := nullif(btrim(coalesce(p_review_note, '')), '');
  v_has_hold boolean := false;
begin
  if not public.has_admin_permission(p_actor_id, 'payments.manage')
     or not public.has_admin_permission(p_actor_id, 'referrals.manage') then
    raise exception 'Payment and referral management permissions required for settlement';
  end if;

  if p_withdrawal_id is null or char_length(v_ref) not between 6 and 120 then
    raise exception 'A valid external payment reference (6 to 120 characters) is required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('withdrawal_settle:' || p_withdrawal_id::text, 0));

  select * into v_settings from public.referral_settings where id = 1 for share;
  if v_settings.id is null
     or coalesce(v_settings.withdrawals_enabled, false) = false
     or coalesce(v_settings.kyc_hold_active, true) = true then
    raise exception 'Real-money payouts and settlement are disabled while compliance or KYC hold is active';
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

  if exists (
    select 1
    from public.wallet_transactions wt
    where wt.idempotency_key = 'withdrawal_paid:' || v_req.id::text
  ) then
    raise exception 'Withdrawal request is already finalized';
  end if;

  select exists (
    select 1
    from public.wallet_transactions wt
    where wt.idempotency_key = 'withdrawal_hold:' || v_req.id::text
  ) into v_has_hold;

  select * into v_wallet
  from public.wallet_accounts
  where user_id = v_req.user_id
  for update;

  if v_wallet.user_id is null then
    raise exception 'Student wallet account not found';
  end if;

  if v_wallet.is_frozen then
    raise exception 'Wallet is currently frozen by an administrator';
  end if;

  if v_wallet.clawback_deficit_paise > 0 then
    raise exception 'Outstanding clawback deficit must be cleared before settlement';
  end if;

  if v_has_hold then
    -- Amount was already moved out of available_balance_paise into reserved_balance_paise.
    -- Deduct only reserved_balance_paise so available_balance_paise is NEVER deducted twice.
    if v_wallet.reserved_balance_paise < v_req.amount_paise then
      raise exception 'Reserved balance is insufficient for settlement';
    end if;

    update public.wallet_accounts
       set reserved_balance_paise = reserved_balance_paise - v_req.amount_paise,
           withdrawn_total_paise = withdrawn_total_paise + v_req.amount_paise,
           updated_at = now()
     where user_id = v_req.user_id
     returning * into v_wallet;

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
      v_req.user_id,
      'withdrawal_paid',
      'debit',
      0,
      0,
      0,
      -v_req.amount_paise,
      v_wallet.available_balance_paise,
      v_wallet.pending_balance_paise,
      v_wallet.reserved_balance_paise,
      v_wallet.clawback_deficit_paise,
      'withdrawal_request',
      v_req.id,
      'withdrawal_paid:' || v_req.id::text,
      jsonb_build_object(
        'withdrawal_request_id', v_req.id,
        'settled_amount_paise', v_req.amount_paise,
        'payment_reference', v_ref
      )
    )
    on conflict (idempotency_key) do nothing;
  else
    -- Legacy non-reserved withdrawal settlement: debit available balance once.
    if v_wallet.available_balance_paise < v_req.amount_paise then
      raise exception 'Available wallet balance is insufficient for settlement';
    end if;

    update public.wallet_accounts
       set available_balance_paise = available_balance_paise - v_req.amount_paise,
           withdrawn_total_paise = withdrawn_total_paise + v_req.amount_paise,
           updated_at = now()
     where user_id = v_req.user_id
     returning * into v_wallet;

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
      v_req.user_id,
      'withdrawal_paid',
      'debit',
      v_req.amount_paise,
      0,
      0,
      0,
      v_wallet.available_balance_paise,
      v_wallet.pending_balance_paise,
      v_wallet.reserved_balance_paise,
      v_wallet.clawback_deficit_paise,
      'withdrawal_request',
      v_req.id,
      'withdrawal_paid:' || v_req.id::text,
      jsonb_build_object(
        'withdrawal_request_id', v_req.id,
        'settled_amount_paise', v_req.amount_paise,
        'payment_reference', v_ref
      )
    )
    on conflict (idempotency_key) do nothing;
  end if;

  update public.withdrawal_requests
     set status = 'paid',
         payment_reference = v_ref,
         admin_notes = coalesce(v_note, admin_notes),
         reviewed_by = coalesce(reviewed_by, p_actor_id),
         reviewed_at = coalesce(reviewed_at, now()),
         settled_by = p_actor_id,
         settled_at = now(),
         updated_at = now()
   where id = p_withdrawal_id
   returning * into v_req;

  insert into public.admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
  values (
    p_actor_id,
    'withdrawal.settled',
    'withdrawal_request',
    p_withdrawal_id,
    jsonb_build_object(
      'amount_paise', v_req.amount_paise,
      'payment_reference', v_ref,
      'reviewNote', v_note
    )
  );

  return v_req;
end;
$function$;

revoke all on function public.admin_settle_withdrawal_request(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_settle_withdrawal_request(uuid, uuid, text, text) to service_role;
