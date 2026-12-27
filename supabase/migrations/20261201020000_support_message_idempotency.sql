-- Phase 2D Hardening: Database-level atomic idempotency for support messages.
-- Replaces check-then-insert race windows with ticket-locked + unique-indexed
-- (ticket_id, sender_id, client_submission_id) deduplication inside
-- reply_support_ticket_atomically().
-- Do NOT execute automatically on production without explicit review/approval.

alter table public.support_ticket_messages
  add column if not exists client_submission_id uuid;

create unique index if not exists support_ticket_messages_ticket_sender_submission_uidx
  on public.support_ticket_messages (ticket_id, sender_id, client_submission_id)
  where client_submission_id is not null
    and sender_id is not null;

-- Drop the prior 4-parameter signature so adding p_client_submission_id does not
-- leave two overloaded variants of reply_support_ticket_atomically.
drop function if exists public.reply_support_ticket_atomically(uuid, uuid, text, boolean);

create or replace function public.reply_support_ticket_atomically(
  p_actor_id uuid,
  p_ticket_id uuid,
  p_body text,
  p_is_internal boolean default false,
  p_client_submission_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_required_permission text := case
    when coalesce(p_is_internal, false) then 'support.tickets.internal_note'
    else 'support.tickets.reply'
  end;
  v_actor_role text;
  v_can_view_team boolean;
  v_ticket public.support_tickets%rowtype;
  v_existing_message public.support_ticket_messages%rowtype;
  v_clean_body text := btrim(coalesce(p_body, ''));
  v_now timestamptz := now();
  v_message public.support_ticket_messages%rowtype;
  v_updated public.support_tickets%rowtype;
begin
  if p_actor_id is null then
    raise exception 'Support reply permission required';
  end if;

  if p_ticket_id is null or p_is_internal is null then
    raise exception 'Invalid support reply payload';
  end if;

  if char_length(v_clean_body) < 1 or char_length(v_clean_body) > 5000 then
    raise exception 'Message must be between 1 and 5000 characters';
  end if;

  -- Lock acting staff member BEFORE verifying active permissions/role or locking ticket row.
  perform pg_advisory_xact_lock(
    hashtextextended('support-staff-member:' || p_actor_id::text, 0)
  );

  if not public.has_support_permission(p_actor_id, v_required_permission) then
    raise exception 'Support reply permission required';
  end if;

  select ss.role into v_actor_role
  from public.support_staff ss
  where ss.user_id = p_actor_id and ss.is_active = true;

  if v_actor_role is null then
    raise exception 'Support reply permission required';
  end if;

  v_can_view_team := public.has_support_permission(p_actor_id, 'support.tickets.view_team');

  -- Lock the parent ticket row FIRST so concurrent retries sharing
  -- (p_ticket_id, p_actor_id, p_client_submission_id) serialize cleanly.
  select * into v_ticket
  from public.support_tickets
  where id = p_ticket_id
  for update;

  if not found then
    raise exception 'Support ticket not found';
  end if;

  if not v_can_view_team and v_ticket.assigned_to is distinct from p_actor_id then
    raise exception 'You do not have access to this ticket';
  end if;

  if p_client_submission_id is not null then
    select * into v_existing_message
    from public.support_ticket_messages
    where ticket_id = p_ticket_id
      and sender_id = p_actor_id
      and client_submission_id = p_client_submission_id
    limit 1;

    if found then
      if v_existing_message.is_internal is distinct from p_is_internal
         or btrim(v_existing_message.body) is distinct from v_clean_body then
        raise exception 'Duplicate client submission identifier cannot be reused for a different message'
          using errcode = '23505';
      end if;

      return jsonb_build_object(
        'message', to_jsonb(v_existing_message),
        'ticket', to_jsonb(v_ticket),
        'duplicate', true
      );
    end if;
  end if;

  if not p_is_internal and v_ticket.status = 'closed' then
    raise exception 'Closed tickets cannot receive public replies until reopened';
  end if;

  insert into public.support_ticket_messages (
    ticket_id,
    sender_id,
    sender_type,
    sender_role,
    body,
    is_internal,
    client_submission_id,
    created_at
  ) values (
    p_ticket_id,
    p_actor_id,
    'admin',
    v_actor_role,
    v_clean_body,
    p_is_internal,
    p_client_submission_id,
    v_now
  )
  returning * into v_message;

  if p_is_internal then
    update public.support_tickets
    set
      last_message_at = v_now,
      updated_at = v_now
    where id = p_ticket_id
    returning * into v_updated;
  else
    update public.support_tickets
    set
      status = 'waiting_for_user',
      first_responded_at = coalesce(first_responded_at, v_now),
      resolved_at = case when v_ticket.status = 'resolved' then null else resolved_at end,
      reopened_at = case when v_ticket.status = 'resolved' then v_now else reopened_at end,
      reopened_count = case when v_ticket.status = 'resolved' then reopened_count + 1 else reopened_count end,
      last_message_at = v_now,
      updated_at = v_now
    where id = p_ticket_id
    returning * into v_updated;
  end if;

  insert into public.support_ticket_events (
    ticket_id, actor_id, actor_type, event_type, metadata, created_at
  ) values (
    p_ticket_id,
    p_actor_id,
    v_actor_role,
    case when p_is_internal then 'internal_note_added' else 'public_reply_sent' end,
    jsonb_build_object(
      'message_id', v_message.id,
      'is_internal', p_is_internal
    ),
    v_now
  );

  insert into public.support_audit_logs (
    actor_id, actor_role, action, target_type, target_id, metadata, created_at
  ) values (
    p_actor_id,
    v_actor_role,
    case when p_is_internal then 'support_ticket.internal_note_added' else 'support_ticket.reply_sent' end,
    'support_ticket',
    p_ticket_id::text,
    jsonb_build_object(
      'message_id', v_message.id,
      'is_internal', p_is_internal
    ),
    v_now
  );

  -- Customer notifications are strictly restricted to committed non-duplicate public replies.
  if not p_is_internal and v_ticket.user_id is not null and v_ticket.user_id <> p_actor_id then
    insert into public.support_notifications (
      recipient_user_id, recipient_kind, ticket_id, notification_type, source_event_key, title, created_at
    ) values (
      v_ticket.user_id,
      'customer',
      p_ticket_id,
      'support_replied',
      'message:' || v_message.id::text,
      left('New support reply: ' || coalesce(v_updated.subject, 'Support request'), 240),
      v_now
    )
    on conflict (recipient_user_id, notification_type, source_event_key)
    where source_event_key is not null do nothing;
  end if;

  return jsonb_build_object(
    'message', to_jsonb(v_message),
    'ticket', to_jsonb(v_updated),
    'duplicate', false
  );
end;
$function$;

revoke all on function public.reply_support_ticket_atomically(uuid, uuid, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.reply_support_ticket_atomically(uuid, uuid, text, boolean, uuid) to service_role;
