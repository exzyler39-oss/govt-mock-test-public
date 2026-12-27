-- Notification Fix Phase: Complete Student & Support Team Notification Delivery
-- Additive forward migration ONLY. Preserves all existing support tables,
-- history, RLS, and service_role RPC boundaries without altering historical data.
-- Do NOT execute automatically against Production without explicit approval.

-- ============================================================================
-- 1. Support 'ticket_created' in public.support_notifications
-- ============================================================================

alter table public.support_notifications
  drop constraint if exists support_notifications_notification_type_check;

alter table public.support_notifications
  add constraint support_notifications_notification_type_check
  check (
    notification_type in (
      'ticket_created',
      'ticket_assigned',
      'ticket_reassigned',
      'ticket_escalated',
      'customer_replied',
      'support_replied',
      'sla_overdue'
    )
  );

alter table public.support_notifications
  drop constraint if exists support_notifications_recipient_type_consistency_check;

alter table public.support_notifications
  add constraint support_notifications_recipient_type_consistency_check
  check (
    (
      recipient_kind = 'customer'
      and notification_type = 'support_replied'
    )
    or (
      recipient_kind = 'staff'
      and notification_type in (
        'ticket_created',
        'ticket_assigned',
        'ticket_reassigned',
        'ticket_escalated',
        'customer_replied',
        'sla_overdue'
      )
    )
  );

-- ============================================================================
-- 2. Atomic Student Support Ticket Creation RPC (with staff 'ticket_created')
-- ============================================================================

create or replace function public.create_support_ticket_atomically(
  p_customer_id uuid,
  p_subject text,
  p_category text,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_clean_subject text := btrim(coalesce(p_subject, ''));
  v_clean_category text := lower(btrim(coalesce(p_category, '')));
  v_clean_message text := btrim(coalesce(p_message, ''));
  v_now timestamptz := now();
  v_sla_due_at timestamptz := v_now + interval '24 hours';
  v_ticket public.support_tickets%rowtype;
  v_message public.support_ticket_messages%rowtype;
  v_has_other_manager boolean := false;
begin
  if p_customer_id is null then
    raise exception 'Sign in before creating a support request';
  end if;

  if char_length(v_clean_subject) < 3 or char_length(v_clean_subject) > 120 then
    raise exception 'Subject must be between 3 and 120 characters';
  end if;

  if v_clean_category not in (
    'getting_started',
    'exam_selection',
    'mock_tests',
    'payments',
    'account',
    'technical',
    'other'
  ) then
    raise exception 'Choose a valid support category';
  end if;

  if char_length(v_clean_message) < 1 or char_length(v_clean_message) > 5000 then
    raise exception 'Message must be between 1 and 5000 characters';
  end if;

  insert into public.support_tickets (
    user_id,
    subject,
    category,
    status,
    priority,
    assigned_to,
    sla_due_at,
    last_message_at,
    created_at,
    updated_at
  ) values (
    p_customer_id,
    v_clean_subject,
    v_clean_category,
    'open',
    'normal',
    null,
    v_sla_due_at,
    v_now,
    v_now,
    v_now
  )
  returning * into v_ticket;

  insert into public.support_ticket_messages (
    ticket_id,
    sender_id,
    sender_type,
    sender_role,
    body,
    is_internal,
    created_at
  ) values (
    v_ticket.id,
    p_customer_id,
    'customer',
    'customer',
    v_clean_message,
    false,
    v_now
  )
  returning * into v_message;

  insert into public.support_ticket_events (
    ticket_id,
    actor_id,
    actor_type,
    event_type,
    metadata,
    created_at
  ) values (
    v_ticket.id,
    p_customer_id,
    'customer',
    'created',
    jsonb_build_object(
      'message_id', v_message.id,
      'category', v_clean_category
    ),
    v_now
  );

  select exists (
    select 1
    from public.support_staff ss
    join auth.users u on u.id = ss.user_id
    where ss.role = 'support_manager'
      and ss.is_active = true
      and (u.banned_until is null or u.banned_until <= v_now)
      and ss.user_id <> p_customer_id
  ) into v_has_other_manager;

  insert into public.support_notifications (
    recipient_user_id,
    recipient_kind,
    ticket_id,
    notification_type,
    source_event_key,
    title,
    created_at
  )
  select
    ss.user_id,
    'staff',
    v_ticket.id,
    'ticket_created',
    'ticket:' || lower(v_ticket.id::text),
    left('New support ticket: ' || coalesce(v_ticket.subject, 'Support request'), 240),
    v_now
  from public.support_staff ss
  join auth.users u on u.id = ss.user_id
  where ss.role = 'support_manager'
    and ss.is_active = true
    and (u.banned_until is null or u.banned_until <= v_now)
    and (
      not v_has_other_manager
      or ss.user_id <> p_customer_id
    )
  on conflict (recipient_user_id, notification_type, source_event_key)
  where source_event_key is not null do nothing;

  return jsonb_build_object(
    'ticket', jsonb_build_object(
      'id', v_ticket.id,
      'subject', v_ticket.subject,
      'category', v_ticket.category,
      'status', v_ticket.status,
      'priority', v_ticket.priority,
      'last_message_at', v_ticket.last_message_at,
      'created_at', v_ticket.created_at,
      'updated_at', v_ticket.updated_at
    ),
    'message', to_jsonb(v_message)
  );
end;
$function$;

revoke all on function public.create_support_ticket_atomically(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.create_support_ticket_atomically(uuid, text, text, text) to service_role;

-- ============================================================================
-- 3. Staff & Admin Public Replies: Always Notify Ticket Owner (Not Internal)
-- ============================================================================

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
  v_is_reopening boolean := false;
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

  v_is_reopening := (not p_is_internal) and v_ticket.status = 'resolved';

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
      resolved_at = case when v_is_reopening then null else resolved_at end,
      reopened_at = case when v_is_reopening then v_now else reopened_at end,
      reopened_count = case when v_is_reopening then reopened_count + 1 else reopened_count end,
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

  if v_is_reopening then
    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_actor_id,
      v_actor_role,
      'reopened',
      jsonb_build_object(
        'previous_status', v_ticket.status,
        'new_status', v_updated.status,
        'trigger', 'staff_public_reply',
        'message_id', v_message.id
      ),
      v_now
    );
  end if;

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
  -- Delivered to the ticket owner (including when staff replies in a shared-session account)
  -- and never creates a staff notification for the replying actor.
  if not p_is_internal and v_ticket.user_id is not null then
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

create or replace function public.admin_reply_support_ticket_atomically(
  p_admin_id uuid,
  p_ticket_id uuid,
  p_body text,
  p_is_internal boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_admin_role text;
  v_audit_role text;
  v_clean_body text := btrim(coalesce(p_body, ''));
  v_now timestamptz := now();
  v_ticket public.support_tickets%rowtype;
  v_updated public.support_tickets%rowtype;
  v_message public.support_ticket_messages%rowtype;
  v_is_reopening boolean := false;
begin
  if p_admin_id is null then
    raise exception 'Admin support permission required';
  end if;

  if p_ticket_id is null or p_is_internal is null then
    raise exception 'Invalid admin reply payload';
  end if;

  if char_length(v_clean_body) < 1 or char_length(v_clean_body) > 5000 then
    raise exception 'Message must be between 1 and 5000 characters';
  end if;

  perform ar.user_id
  from public.admin_roles ar
  where ar.user_id = p_admin_id
  order by ar.user_id
  for share;

  select ar.role into v_admin_role
  from public.admin_roles ar
  where ar.user_id = p_admin_id and ar.is_active = true
  limit 1;

  if v_admin_role is null or not public.has_admin_permission(p_admin_id, 'support.manage') then
    raise exception 'Admin support permission required';
  end if;

  v_audit_role := case when v_admin_role = 'super_admin' then 'super_admin' else 'system' end;

  select * into v_ticket
  from public.support_tickets
  where id = p_ticket_id
  for update;

  if not found then
    raise exception 'Support ticket not found';
  end if;

  if not p_is_internal and v_ticket.status = 'closed' then
    raise exception 'Closed tickets cannot receive public replies until reopened';
  end if;

  v_is_reopening := (not p_is_internal) and v_ticket.status = 'resolved';

  insert into public.support_ticket_messages (
    ticket_id,
    sender_id,
    sender_type,
    sender_role,
    body,
    is_internal,
    created_at
  ) values (
    p_ticket_id,
    p_admin_id,
    'admin',
    v_admin_role,
    v_clean_body,
    p_is_internal,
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
      resolved_at = case when v_is_reopening then null else resolved_at end,
      reopened_at = case when v_is_reopening then v_now else reopened_at end,
      reopened_count = case when v_is_reopening then reopened_count + 1 else reopened_count end,
      last_message_at = v_now,
      updated_at = v_now
    where id = p_ticket_id
    returning * into v_updated;
  end if;

  insert into public.support_ticket_events (
    ticket_id, actor_id, actor_type, event_type, metadata, created_at
  ) values (
    p_ticket_id,
    p_admin_id,
    'admin',
    case when p_is_internal then 'internal_note_added' else 'public_reply_sent' end,
    jsonb_build_object(
      'message_id', v_message.id,
      'is_internal', p_is_internal,
      'source', 'legacy_admin'
    ),
    v_now
  );

  if v_is_reopening then
    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_admin_id,
      'admin',
      'reopened',
      jsonb_build_object(
        'previous_status', v_ticket.status,
        'new_status', v_updated.status,
        'trigger', 'admin_public_reply',
        'message_id', v_message.id
      ),
      v_now
    );
  end if;

  insert into public.support_audit_logs (
    actor_id, actor_role, action, target_type, target_id, metadata, created_at
  ) values (
    p_admin_id,
    v_audit_role,
    case when p_is_internal then 'support_ticket.legacy_admin_internal_note' else 'support_ticket.legacy_admin_reply' end,
    'support_ticket',
    p_ticket_id::text,
    jsonb_build_object(
      'admin_role', v_admin_role,
      'message_id', v_message.id,
      'is_internal', p_is_internal
    ),
    v_now
  );

  insert into public.admin_audit_logs (
    admin_user_id, action, target_type, target_id, metadata
  ) values (
    p_admin_id,
    case when p_is_internal then 'support_ticket.internal_note_added' else 'support_ticket.reply_sent' end,
    'support_ticket',
    p_ticket_id,
    jsonb_build_object(
      'message_id', v_message.id,
      'is_internal', p_is_internal
    )
  );

  if not p_is_internal and v_ticket.user_id is not null then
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
    'message', jsonb_build_object(
      'id', v_message.id,
      'ticket_id', v_message.ticket_id,
      'sender_id', v_message.sender_id,
      'sender_type', v_message.sender_type,
      'body', v_message.body,
      'is_internal', v_message.is_internal,
      'created_at', v_message.created_at
    ),
    'ticket', to_jsonb(v_updated)
  );
end;
$function$;

revoke all on function public.admin_reply_support_ticket_atomically(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_reply_support_ticket_atomically(uuid, uuid, text, boolean) to service_role;

-- ============================================================================
-- 4. Customer Reply Staff Notification: Support Assigned or Active Managers
-- ============================================================================

create or replace function public.reply_customer_support_ticket_atomically(
  p_customer_id uuid,
  p_ticket_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_clean_body text := btrim(coalesce(p_body, ''));
  v_now timestamptz := now();
  v_ticket public.support_tickets%rowtype;
  v_updated public.support_tickets%rowtype;
  v_message public.support_ticket_messages%rowtype;
  v_is_reopening boolean := false;
  v_is_returning_to_queue boolean := false;
  v_next_status text;
  v_has_other_manager boolean := false;
begin
  if p_customer_id is null or p_ticket_id is null then
    raise exception 'Support request not found';
  end if;

  if char_length(v_clean_body) < 1 or char_length(v_clean_body) > 5000 then
    raise exception 'Message must be between 1 and 5000 characters';
  end if;

  select * into v_ticket
  from public.support_tickets
  where id = p_ticket_id
    and user_id = p_customer_id
  for update;

  if not found then
    raise exception 'Support request not found';
  end if;

  if v_ticket.status = 'closed' then
    raise exception 'This request is closed. Create a new request to get help.';
  end if;

  v_is_reopening := v_ticket.status = 'resolved';
  v_is_returning_to_queue := v_ticket.status = 'waiting_for_user';
  v_next_status := case
    when v_is_reopening or v_is_returning_to_queue then 'open'
    else v_ticket.status
  end;

  insert into public.support_ticket_messages (
    ticket_id,
    sender_id,
    sender_type,
    sender_role,
    body,
    is_internal,
    created_at
  ) values (
    p_ticket_id,
    p_customer_id,
    'customer',
    'customer',
    v_clean_body,
    false,
    v_now
  )
  returning * into v_message;

  update public.support_tickets
  set
    status = v_next_status,
    resolved_at = case when v_is_reopening then null else resolved_at end,
    closed_at = case when v_is_reopening then null else closed_at end,
    reopened_at = case when v_is_reopening then v_now else reopened_at end,
    reopened_count = case when v_is_reopening then reopened_count + 1 else reopened_count end,
    last_message_at = v_now,
    updated_at = v_now
  where id = p_ticket_id
  returning * into v_updated;

  insert into public.support_ticket_events (
    ticket_id, actor_id, actor_type, event_type, metadata, created_at
  ) values (
    p_ticket_id,
    p_customer_id,
    'customer',
    'customer_replied',
    jsonb_build_object('message_id', v_message.id),
    v_now
  );

  if v_is_reopening then
    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_customer_id,
      'customer',
      'reopened',
      jsonb_build_object(
        'previous_status', v_ticket.status,
        'new_status', v_updated.status,
        'trigger', 'customer_reply'
      ),
      v_now
    );
  elsif v_is_returning_to_queue then
    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_customer_id,
      'customer',
      'status_changed',
      jsonb_build_object(
        'previous_status', v_ticket.status,
        'new_status', v_updated.status,
        'trigger', 'customer_reply'
      ),
      v_now
    );
  end if;

  if v_ticket.assigned_to is not null
     and public.is_active_support_staff(v_ticket.assigned_to)
     and v_ticket.assigned_to <> p_customer_id then
    insert into public.support_notifications (
      recipient_user_id, recipient_kind, ticket_id, notification_type, source_event_key, title, created_at
    ) values (
      v_ticket.assigned_to,
      'staff',
      p_ticket_id,
      'customer_replied',
      'message:' || v_message.id::text,
      left('Student replied: ' || coalesce(v_updated.subject, 'Support request'), 240),
      v_now
    )
    on conflict (recipient_user_id, notification_type, source_event_key)
    where source_event_key is not null do nothing;
  else
    select exists (
      select 1
      from public.support_staff ss
      join auth.users u on u.id = ss.user_id
      where ss.role = 'support_manager'
        and ss.is_active = true
        and (u.banned_until is null or u.banned_until <= v_now)
        and ss.user_id <> p_customer_id
    ) into v_has_other_manager;

    insert into public.support_notifications (
      recipient_user_id, recipient_kind, ticket_id, notification_type, source_event_key, title, created_at
    )
    select
      ss.user_id,
      'staff',
      p_ticket_id,
      'customer_replied',
      'message:' || v_message.id::text,
      left('Student replied: ' || coalesce(v_updated.subject, 'Support request'), 240),
      v_now
    from public.support_staff ss
    join auth.users u on u.id = ss.user_id
    where ss.role = 'support_manager'
      and ss.is_active = true
      and (u.banned_until is null or u.banned_until <= v_now)
      and (
        not v_has_other_manager
        or ss.user_id <> p_customer_id
      )
    on conflict (recipient_user_id, notification_type, source_event_key)
    where source_event_key is not null do nothing;
  end if;

  return jsonb_build_object(
    'message', jsonb_build_object(
      'id', v_message.id,
      'ticket_id', v_message.ticket_id,
      'sender_type', v_message.sender_type,
      'body', v_message.body,
      'is_internal', v_message.is_internal,
      'created_at', v_message.created_at
    ),
    'ticket', to_jsonb(v_updated)
  );
end;
$function$;

revoke all on function public.reply_customer_support_ticket_atomically(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.reply_customer_support_ticket_atomically(uuid, uuid, text) to service_role;
