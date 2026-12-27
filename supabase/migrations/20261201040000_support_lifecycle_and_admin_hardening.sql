-- Phase 2E Audit Hardening Forward Migration
-- 1. Reject assignment/unassignment changes on closed tickets inside assign_support_ticket_atomically().
-- 2. Emit a 'reopened' support_ticket_events row in addition to 'public_reply_sent' when
--    reply_support_ticket_atomically() sends a public staff reply on a resolved ticket.
-- 3. Add legacy /api/admin/support atomic RPCs enforcing ticket lifecycle, escalation, SLA,
--    reopening, assignment history, events, audit logs, and notification privacy invariants
--    while keeping admin_roles permissions strictly separate from support_staff permissions.
-- Do NOT execute automatically on production without explicit approval.

create or replace function public.assign_support_ticket_atomically(
  p_actor_id uuid,
  p_ticket_id uuid,
  p_assignee_id uuid default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_lock_user_id uuid;
  v_actor_role text;
  v_ticket public.support_tickets%rowtype;
  v_previous_assignee uuid;
  v_clean_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_now timestamptz := now();
  v_sla_hours integer;
  v_next_sla timestamptz;
  v_updated public.support_tickets%rowtype;
  v_event_id uuid;
begin
  if p_actor_id is null then
    raise exception 'Ticket assignment permission required';
  end if;

  if p_ticket_id is null then
    raise exception 'Ticket identifier is required';
  end if;

  if v_clean_reason is not null and char_length(v_clean_reason) > 500 then
    raise exception 'Assignment reason must be 500 characters or fewer';
  end if;

  for v_lock_user_id in
    select distinct u
    from unnest(array[p_actor_id, p_assignee_id]) as t(u)
    where u is not null
    order by u
  loop
    perform pg_advisory_xact_lock(
      hashtextextended('support-staff-member:' || v_lock_user_id::text, 0)
    );
  end loop;

  if not public.has_support_permission(p_actor_id, 'support.tickets.assign') then
    raise exception 'Ticket assignment permission required';
  end if;

  select ss.role into v_actor_role
  from public.support_staff ss
  where ss.user_id = p_actor_id and ss.is_active = true;

  if v_actor_role is null then
    raise exception 'Ticket assignment permission required';
  end if;

  if p_assignee_id is not null and not public.is_active_support_staff(p_assignee_id) then
    raise exception 'Tickets can only be assigned to an active support staff member';
  end if;

  select * into v_ticket
  from public.support_tickets
  where id = p_ticket_id
  for update;

  if not found then
    raise exception 'Support ticket not found';
  end if;

  if v_ticket.status = 'closed' then
    raise exception 'Reopen closed tickets before changing assignment';
  end if;

  v_previous_assignee := v_ticket.assigned_to;

  if v_previous_assignee is not distinct from p_assignee_id then
    return jsonb_build_object(
      'ticket', to_jsonb(v_ticket),
      'changed', false,
      'previous_assignee', v_previous_assignee,
      'new_assignee', p_assignee_id
    );
  end if;

  v_sla_hours := case v_ticket.priority
    when 'urgent' then 4
    when 'high' then 12
    when 'normal' then 24
    when 'low' then 48
    else 24
  end;
  v_next_sla := coalesce(v_ticket.sla_due_at, coalesce(v_ticket.created_at, v_now) + make_interval(hours => v_sla_hours));

  update public.support_tickets
  set
    assigned_to = p_assignee_id,
    assigned_at = case when p_assignee_id is null then null else v_now end,
    sla_due_at = v_next_sla,
    updated_at = v_now
  where id = p_ticket_id
  returning * into v_updated;

  insert into public.support_ticket_assignment_history (
    ticket_id, previous_assignee, new_assignee, assigned_by, reason, created_at
  ) values (
    p_ticket_id, v_previous_assignee, p_assignee_id, p_actor_id, v_clean_reason, v_now
  );

  insert into public.support_ticket_events (
    ticket_id, actor_id, actor_type, event_type, metadata, created_at
  ) values (
    p_ticket_id,
    p_actor_id,
    v_actor_role,
    case when p_assignee_id is null then 'unassigned' else 'assigned' end,
    jsonb_build_object(
      'previous_assignee', v_previous_assignee,
      'new_assignee', p_assignee_id,
      'reason', v_clean_reason
    ),
    v_now
  )
  returning id into v_event_id;

  insert into public.support_audit_logs (
    actor_id, actor_role, action, target_type, target_id, metadata, created_at
  ) values (
    p_actor_id,
    v_actor_role,
    case when p_assignee_id is null then 'support_ticket.unassigned' else 'support_ticket.assigned' end,
    'support_ticket',
    p_ticket_id::text,
    jsonb_build_object(
      'previous_assignee', v_previous_assignee,
      'new_assignee', p_assignee_id,
      'reason', v_clean_reason
    ),
    v_now
  );

  if p_assignee_id is not null and p_assignee_id <> p_actor_id then
    insert into public.support_notifications (
      recipient_user_id, recipient_kind, ticket_id, notification_type, source_event_key, title, created_at
    ) values (
      p_assignee_id,
      'staff',
      p_ticket_id,
      case when v_previous_assignee is null then 'ticket_assigned' else 'ticket_reassigned' end,
      'event:' || v_event_id::text,
      left('Ticket assigned: ' || coalesce(v_updated.subject, 'Support request'), 240),
      v_now
    )
    on conflict (recipient_user_id, notification_type, source_event_key)
    where source_event_key is not null do nothing;
  end if;

  return jsonb_build_object(
    'ticket', to_jsonb(v_updated),
    'changed', true,
    'previous_assignee', v_previous_assignee,
    'new_assignee', p_assignee_id
  );
end;
$function$;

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

create or replace function public.admin_update_support_ticket_atomically(
  p_admin_id uuid,
  p_ticket_id uuid,
  p_status text default null,
  p_priority text default null,
  p_has_assigned_to boolean default false,
  p_assigned_to uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_admin_role text;
  v_audit_role text;
  v_ticket public.support_tickets%rowtype;
  v_updated public.support_tickets%rowtype;
  v_now timestamptz := now();
  v_next_status text;
  v_next_priority text;
  v_next_assigned_to uuid;
  v_next_assigned_at timestamptz;
  v_is_reopening boolean := false;
  v_reopened_at timestamptz;
  v_reopened_count integer;
  v_resolved_at timestamptz;
  v_closed_at timestamptz;
  v_sla_hours integer;
  v_next_sla timestamptz;
  v_assign_event_id uuid;
begin
  if p_admin_id is null or not public.has_admin_permission(p_admin_id, 'support.manage') then
    raise exception 'Admin support permission required';
  end if;

  if p_ticket_id is null then
    raise exception 'Ticket identifier is required';
  end if;

  if p_status is null and p_priority is null and not coalesce(p_has_assigned_to, false) then
    raise exception 'At least one ticket update field is required';
  end if;

  select ar.role into v_admin_role
  from public.admin_roles ar
  where ar.user_id = p_admin_id and ar.is_active = true
  limit 1;

  if v_admin_role is null then
    raise exception 'Admin support permission required';
  end if;

  v_audit_role := case when v_admin_role = 'super_admin' then 'super_admin' else 'system' end;

  if coalesce(p_has_assigned_to, false) and p_assigned_to is not null then
    if not public.is_active_staff(p_assigned_to) then
      raise exception 'Tickets can only be assigned to an active staff member';
    end if;
  end if;

  select * into v_ticket
  from public.support_tickets
  where id = p_ticket_id
  for update;

  if not found then
    raise exception 'Support ticket not found';
  end if;

  v_next_status := v_ticket.status;
  v_next_priority := v_ticket.priority;
  v_next_assigned_to := v_ticket.assigned_to;
  v_next_assigned_at := v_ticket.assigned_at;
  v_reopened_at := v_ticket.reopened_at;
  v_reopened_count := v_ticket.reopened_count;
  v_resolved_at := v_ticket.resolved_at;
  v_closed_at := v_ticket.closed_at;

  if p_status is not null then
    if p_status not in ('open', 'in_progress', 'waiting_for_user', 'resolved', 'closed') then
      raise exception 'Unsupported ticket status value';
    end if;

    v_next_status := p_status;

    if v_next_status is distinct from v_ticket.status then
      if v_ticket.status = 'closed' then
        if v_next_status = 'resolved' then
          raise exception 'Closed tickets cannot transition directly to resolved; reopen to open or in_progress first';
        end if;
        if v_next_status not in ('open', 'in_progress') then
          raise exception 'Reopen a closed ticket to Open or In Progress before setting other statuses';
        end if;
        v_is_reopening := true;
      elsif v_ticket.status = 'resolved' and v_next_status in ('open', 'in_progress', 'waiting_for_user') then
        v_is_reopening := true;
      end if;
    end if;

    if v_is_reopening then
      v_reopened_at := v_now;
      v_reopened_count := v_ticket.reopened_count + 1;
      v_resolved_at := null;
      v_closed_at := null;
    elsif v_next_status = 'resolved' then
      v_resolved_at := coalesce(v_ticket.resolved_at, v_now);
      v_closed_at := null;
    elsif v_next_status = 'closed' then
      v_resolved_at := coalesce(v_ticket.resolved_at, v_now);
      v_closed_at := coalesce(v_ticket.closed_at, v_now);
    end if;
  end if;

  if v_ticket.is_escalated and v_next_status in ('resolved', 'closed') then
    raise exception 'Clear escalation in the Support Portal before resolving or closing an escalated ticket';
  end if;

  if p_priority is not null then
    if p_priority not in ('low', 'normal', 'high', 'urgent') then
      raise exception 'Invalid ticket priority value';
    end if;
    if v_ticket.status = 'closed' and not v_is_reopening then
      raise exception 'Reopen closed tickets before changing priority';
    end if;
    v_next_priority := p_priority;
  end if;

  if coalesce(p_has_assigned_to, false) then
    if v_ticket.status = 'closed' and not v_is_reopening then
      raise exception 'Reopen closed tickets before changing assignment';
    end if;
    if v_ticket.assigned_to is distinct from p_assigned_to then
      v_next_assigned_to := p_assigned_to;
      v_next_assigned_at := case when p_assigned_to is null then null else v_now end;
    end if;
  end if;

  v_sla_hours := case v_next_priority
    when 'urgent' then 4
    when 'high' then 12
    when 'normal' then 24
    when 'low' then 48
    else 24
  end;
  v_next_sla := coalesce(v_ticket.created_at, v_now) + make_interval(hours => v_sla_hours);

  update public.support_tickets
  set
    status = v_next_status,
    priority = v_next_priority,
    assigned_to = v_next_assigned_to,
    assigned_at = v_next_assigned_at,
    resolved_at = v_resolved_at,
    closed_at = v_closed_at,
    reopened_at = v_reopened_at,
    reopened_count = v_reopened_count,
    sla_due_at = case
      when p_priority is not null and v_ticket.priority is distinct from v_next_priority then v_next_sla
      when v_ticket.assigned_to is distinct from v_next_assigned_to then coalesce(v_ticket.sla_due_at, v_next_sla)
      else v_ticket.sla_due_at
    end,
    updated_at = v_now
  where id = p_ticket_id
  returning * into v_updated;

  if v_ticket.status is distinct from v_next_status or v_is_reopening then
    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_admin_id,
      'admin',
      case
        when v_is_reopening then 'reopened'
        when v_next_status = 'resolved' then 'resolved'
        when v_next_status = 'closed' then 'closed'
        else 'status_changed'
      end,
      jsonb_build_object(
        'previous_status', v_ticket.status,
        'new_status', v_next_status,
        'source', 'legacy_admin'
      ),
      v_now
    );
  end if;

  if v_ticket.priority is distinct from v_next_priority then
    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_admin_id,
      'admin',
      'priority_changed',
      jsonb_build_object(
        'previous_priority', v_ticket.priority,
        'new_priority', v_next_priority,
        'source', 'legacy_admin'
      ),
      v_now
    );
  end if;

  if v_ticket.assigned_to is distinct from v_next_assigned_to then
    insert into public.support_ticket_assignment_history (
      ticket_id, previous_assignee, new_assignee, assigned_by, reason, created_at
    ) values (
      p_ticket_id, v_ticket.assigned_to, v_next_assigned_to, p_admin_id, 'Updated via Admin Support workspace', v_now
    );

    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_admin_id,
      'admin',
      case when v_next_assigned_to is null then 'unassigned' else 'assigned' end,
      jsonb_build_object(
        'previous_assignee', v_ticket.assigned_to,
        'new_assignee', v_next_assigned_to,
        'source', 'legacy_admin'
      ),
      v_now
    )
    returning id into v_assign_event_id;

    if v_next_assigned_to is not null
       and v_next_assigned_to <> p_admin_id
       and public.is_active_support_staff(v_next_assigned_to) then
      insert into public.support_notifications (
        recipient_user_id, recipient_kind, ticket_id, notification_type, source_event_key, title, created_at
      ) values (
        v_next_assigned_to,
        'staff',
        p_ticket_id,
        case when v_ticket.assigned_to is null then 'ticket_assigned' else 'ticket_reassigned' end,
        'event:' || v_assign_event_id::text,
        left('Ticket assigned: ' || coalesce(v_updated.subject, 'Support request'), 240),
        v_now
      )
      on conflict (recipient_user_id, notification_type, source_event_key)
      where source_event_key is not null do nothing;
    end if;
  end if;

  insert into public.support_audit_logs (
    actor_id, actor_role, action, target_type, target_id, metadata, created_at
  ) values (
    p_admin_id,
    v_audit_role,
    'support_ticket.legacy_admin_updated',
    'support_ticket',
    p_ticket_id::text,
    jsonb_build_object(
      'admin_role', v_admin_role,
      'previous_status', v_ticket.status,
      'new_status', v_next_status,
      'previous_priority', v_ticket.priority,
      'new_priority', v_next_priority,
      'previous_assigned_to', v_ticket.assigned_to,
      'new_assigned_to', v_next_assigned_to
    ),
    v_now
  );

  insert into public.admin_audit_logs (
    admin_user_id, action, target_type, target_id, metadata
  ) values (
    p_admin_id,
    'support_ticket.updated',
    'support_ticket',
    p_ticket_id,
    jsonb_build_object(
      'previous_status', v_ticket.status,
      'new_status', v_next_status,
      'previous_priority', v_ticket.priority,
      'new_priority', v_next_priority,
      'previous_assigned_to', v_ticket.assigned_to,
      'new_assigned_to', v_next_assigned_to
    )
  );

  return jsonb_build_object('ticket', to_jsonb(v_updated));
end;
$function$;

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
  if p_admin_id is null or not public.has_admin_permission(p_admin_id, 'support.manage') then
    raise exception 'Admin support permission required';
  end if;

  if p_ticket_id is null or p_is_internal is null then
    raise exception 'Invalid admin reply payload';
  end if;

  if char_length(v_clean_body) < 1 or char_length(v_clean_body) > 5000 then
    raise exception 'Message must be between 1 and 5000 characters';
  end if;

  select ar.role into v_admin_role
  from public.admin_roles ar
  where ar.user_id = p_admin_id and ar.is_active = true
  limit 1;

  if v_admin_role is null then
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

  if not p_is_internal and v_ticket.user_id is not null and v_ticket.user_id <> p_admin_id then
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

revoke all on function public.assign_support_ticket_atomically(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.reply_support_ticket_atomically(uuid, uuid, text, boolean, uuid) from public, anon, authenticated;
revoke all on function public.admin_update_support_ticket_atomically(uuid, uuid, text, text, boolean, uuid) from public, anon, authenticated;
revoke all on function public.admin_reply_support_ticket_atomically(uuid, uuid, text, boolean) from public, anon, authenticated;

grant execute on function public.assign_support_ticket_atomically(uuid, uuid, uuid, text) to service_role;
grant execute on function public.reply_support_ticket_atomically(uuid, uuid, text, boolean, uuid) to service_role;
grant execute on function public.admin_update_support_ticket_atomically(uuid, uuid, text, text, boolean, uuid) to service_role;
grant execute on function public.admin_reply_support_ticket_atomically(uuid, uuid, text, boolean) to service_role;
