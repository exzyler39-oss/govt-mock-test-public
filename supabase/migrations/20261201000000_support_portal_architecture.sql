-- Phase 2A: Independent Support Team Portal database and permission architecture.
-- Preserves existing student support access (public.support_tickets / public.support_ticket_messages)
-- and existing /admin roles (public.admin_roles / public.admin_audit_logs).
-- Do NOT execute automatically on production without explicit approval.

-- ============================================================================
-- 1. Support Staff Membership & Role Model
-- ============================================================================

create table if not exists public.support_staff (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  role text not null check (role in ('support_manager', 'support_agent')),
  is_active boolean not null default true,
  invited_by uuid references auth.users(id) on delete set null,
  deactivated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint support_staff_active_deactivated_check
    check (
      (is_active = true and deactivated_at is null)
      or (is_active = false)
    )
);

create index if not exists support_staff_role_active_idx
  on public.support_staff (role, is_active);

-- ============================================================================
-- 2. Backward-Compatible Additive Columns on Existing Support Tables
-- ============================================================================
-- Preserve existing support_tickets.status ('open', 'in_progress',
-- 'waiting_for_user', 'resolved', 'closed') and support_ticket_messages.sender_type
-- ('customer', 'admin') so Student SupportCenter.tsx and AdminSupportClient.tsx
-- continue functioning with zero breaking changes.

alter table public.support_tickets
  add column if not exists assigned_at timestamptz,
  add column if not exists first_responded_at timestamptz,
  add column if not exists sla_due_at timestamptz,
  add column if not exists is_escalated boolean not null default false,
  add column if not exists escalated_at timestamptz,
  add column if not exists escalated_by uuid references auth.users(id) on delete set null,
  add column if not exists escalation_reason text,
  add column if not exists resolved_at timestamptz,
  add column if not exists closed_at timestamptz,
  add column if not exists reopened_at timestamptz,
  add column if not exists reopened_count integer not null default 0;

do $do$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.support_tickets'::regclass
      and conname = 'support_tickets_escalation_reason_length_check'
  ) then
    alter table public.support_tickets
      add constraint support_tickets_escalation_reason_length_check
      check (escalation_reason is null or char_length(escalation_reason) <= 500);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.support_tickets'::regclass
      and conname = 'support_tickets_reopened_count_check'
  ) then
    alter table public.support_tickets
      add constraint support_tickets_reopened_count_check
      check (reopened_count >= 0);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.support_tickets'::regclass
      and conname = 'support_tickets_escalation_consistency_check'
  ) then
    alter table public.support_tickets
      add constraint support_tickets_escalation_consistency_check
      check (
        (
          is_escalated = false
          and escalated_at is null
          and escalated_by is null
          and escalation_reason is null
        )
        or (
          is_escalated = true
          and escalated_at is not null
        )
      );
  end if;
end
$do$;

alter table public.support_ticket_messages
  add column if not exists sender_role text;

do $do$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.support_ticket_messages'::regclass
      and conname = 'support_ticket_messages_sender_role_check'
  ) then
    alter table public.support_ticket_messages
      add constraint support_ticket_messages_sender_role_check
      check (
        sender_role is null
        or sender_role in (
          'customer',
          'support_agent',
          'support_manager',
          'admin',
          'super_admin',
          'moderator'
        )
      );
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.support_ticket_messages'::regclass
      and conname = 'support_ticket_messages_ticket_id_internal_unique'
  ) then
    alter table public.support_ticket_messages
      add constraint support_ticket_messages_ticket_id_internal_unique
      unique (ticket_id, id, is_internal);
  end if;
end
$do$;

-- Add only non-duplicate operational indexes on public.support_tickets by
-- inspecting existing pg_index definitions dynamically.
do $do$
begin
  if not exists (
    select 1
    from pg_index i
    where i.indrelid = 'public.support_tickets'::regclass
      and pg_get_indexdef(i.indexrelid) ilike '%(assigned_to, status, last_message_at%'
  ) then
    create index if not exists support_tickets_assigned_status_last_msg_idx
      on public.support_tickets (assigned_to, status, last_message_at desc);
  end if;

  if not exists (
    select 1
    from pg_index i
    where i.indrelid = 'public.support_tickets'::regclass
      and pg_get_indexdef(i.indexrelid) ilike '%(status, sla_due_at)%'
  ) then
    create index if not exists support_tickets_open_sla_due_idx
      on public.support_tickets (status, sla_due_at)
      where status in ('open', 'in_progress', 'waiting_for_user')
        and sla_due_at is not null;
  end if;

  if not exists (
    select 1
    from pg_index i
    where i.indrelid = 'public.support_tickets'::regclass
      and pg_get_indexdef(i.indexrelid) ilike '%(is_escalated, updated_at%'
  ) then
    create index if not exists support_tickets_escalated_updated_idx
      on public.support_tickets (is_escalated, updated_at desc)
      where is_escalated = true;
  end if;
end
$do$;

-- ============================================================================
-- 3. Support Workflow History, Attachments, Audit Logs & Notifications
-- ============================================================================

create table if not exists public.support_ticket_assignment_history (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  previous_assignee uuid references auth.users(id) on delete set null,
  new_assignee uuid references auth.users(id) on delete set null,
  assigned_by uuid not null references auth.users(id) on delete restrict,
  reason text check (reason is null or char_length(reason) <= 500),
  created_at timestamptz not null default now()
);

create index if not exists support_ticket_assignment_history_ticket_idx
  on public.support_ticket_assignment_history (ticket_id, created_at desc);

create index if not exists support_ticket_assignment_history_assignee_idx
  on public.support_ticket_assignment_history (new_assignee, created_at desc)
  where new_assignee is not null;

create table if not exists public.support_ticket_events (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  actor_type text not null check (
    actor_type in ('customer', 'support_agent', 'support_manager', 'admin', 'system')
  ),
  event_type text not null check (
    event_type in (
      'created',
      'assigned',
      'unassigned',
      'status_changed',
      'priority_changed',
      'escalated',
      'escalation_cleared',
      'reopened',
      'resolved',
      'closed',
      'public_reply_sent',
      'internal_note_added',
      'customer_replied'
    )
  ),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists support_ticket_events_ticket_created_idx
  on public.support_ticket_events (ticket_id, created_at asc);

create table if not exists public.support_ticket_attachments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  message_id uuid not null,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  is_internal boolean not null default false,
  storage_bucket text not null default 'support-attachments' check (storage_bucket = 'support-attachments'),
  storage_path text not null unique,
  file_name text not null check (char_length(btrim(file_name)) between 1 and 255),
  mime_type text not null check (char_length(btrim(mime_type)) between 1 and 120),
  byte_size integer not null check (byte_size > 0 and byte_size <= 5242880),
  created_at timestamptz not null default now(),
  constraint support_ticket_attachments_message_ticket_fk
    foreign key (ticket_id, message_id, is_internal)
    references public.support_ticket_messages (ticket_id, id, is_internal)
    on delete cascade
);

create index if not exists support_ticket_attachments_ticket_message_idx
  on public.support_ticket_attachments (ticket_id, message_id);

create table if not exists public.support_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete restrict,
  actor_role text not null check (
    actor_role in ('super_admin', 'support_manager', 'support_agent', 'system')
  ),
  action text not null check (char_length(btrim(action)) > 0),
  target_type text not null check (char_length(btrim(target_type)) > 0),
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists support_audit_logs_created_at_idx
  on public.support_audit_logs (created_at desc);

create index if not exists support_audit_logs_target_idx
  on public.support_audit_logs (target_type, target_id, created_at desc)
  where target_id is not null;

create table if not exists public.support_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  recipient_kind text not null default 'staff' check (
    recipient_kind in ('staff', 'customer')
  ),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  notification_type text not null check (
    notification_type in (
      'ticket_assigned',
      'ticket_reassigned',
      'ticket_escalated',
      'customer_replied',
      'support_replied',
      'sla_overdue'
    )
  ),
  source_event_key text,
  title text not null check (char_length(btrim(title)) between 1 and 240),
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint support_notifications_read_state_check
    check (
      (is_read = false and read_at is null)
      or (is_read = true and read_at is not null)
    ),
  constraint support_notifications_recipient_type_consistency_check
    check (
      (recipient_kind = 'customer' and notification_type = 'support_replied')
      or (recipient_kind = 'staff' and notification_type in ('ticket_assigned', 'ticket_reassigned', 'ticket_escalated', 'customer_replied', 'sla_overdue'))
    )
);

create index if not exists support_notifications_recipient_unread_idx
  on public.support_notifications (recipient_user_id, recipient_kind, is_read, created_at desc);

create unique index if not exists support_notifications_dedup_idx
  on public.support_notifications (recipient_user_id, notification_type, source_event_key)
  where source_event_key is not null;

-- ============================================================================
-- 4. Row Level Security & Strict Table Privileges
-- ============================================================================
-- All new support-portal tables are server-mediated only (service_role +
-- explicit server permission checks). Neither anon nor authenticated roles may
-- query staff rosters, internal notes metadata, audit logs, or notifications.

alter table public.support_staff enable row level security;
alter table public.support_ticket_assignment_history enable row level security;
alter table public.support_ticket_events enable row level security;
alter table public.support_ticket_attachments enable row level security;
alter table public.support_audit_logs enable row level security;
alter table public.support_notifications enable row level security;

revoke all on table public.support_staff from public, anon, authenticated;
revoke all on table public.support_ticket_assignment_history from public, anon, authenticated;
revoke all on table public.support_ticket_events from public, anon, authenticated;
revoke all on table public.support_ticket_attachments from public, anon, authenticated;
revoke all on table public.support_audit_logs from public, anon, authenticated;
revoke all on table public.support_notifications from public, anon, authenticated;

grant all on table public.support_staff to service_role;
grant all on table public.support_ticket_assignment_history to service_role;
grant all on table public.support_ticket_events to service_role;
grant all on table public.support_ticket_attachments to service_role;
grant all on table public.support_audit_logs to service_role;
grant all on table public.support_notifications to service_role;

-- ============================================================================
-- 5. Support Team Auth & Permission Functions
-- ============================================================================

create or replace function public.is_active_support_staff(p_user_id uuid)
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
      from public.support_staff ss
      join auth.users u on u.id = ss.user_id
      where ss.user_id = p_user_id
        and ss.is_active = true
        and ss.role in ('support_manager', 'support_agent')
        and (u.banned_until is null or u.banned_until <= now())
    );
$function$;

create or replace function public.has_support_permission(
  p_user_id uuid,
  p_permission text
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select
    p_user_id is not null
    and p_permission is not null
    and exists (
      select 1
      from public.support_staff ss
      join auth.users u on u.id = ss.user_id
      where ss.user_id = p_user_id
        and ss.is_active = true
        and (u.banned_until is null or u.banned_until <= now())
        and case ss.role
          when 'support_manager' then p_permission in (
            'support.dashboard.view',
            'support.tickets.view_assigned',
            'support.tickets.view_team',
            'support.tickets.assign',
            'support.tickets.reply',
            'support.tickets.internal_note',
            'support.tickets.change_status',
            'support.tickets.escalate',
            'support.students.view_limited',
            'support.team.view',
            'support.team.manage',
            'support.reports.view'
          )
          when 'support_agent' then p_permission in (
            'support.dashboard.view',
            'support.tickets.view_assigned',
            'support.tickets.reply',
            'support.tickets.internal_note',
            'support.tickets.change_status',
            'support.tickets.escalate',
            'support.students.view_limited'
          )
          else false
        end
    );
$function$;

create or replace function public.get_support_staff_context(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_staff record;
begin
  if p_user_id is null then
    return null;
  end if;

  select
    ss.id,
    ss.user_id,
    ss.role,
    ss.is_active,
    ss.created_at,
    ss.updated_at,
    u.email,
    coalesce(
      nullif(btrim(p.full_name), ''),
      nullif(btrim(u.raw_user_meta_data ->> 'full_name'), '')
    ) as full_name,
    nullif(btrim(coalesce(p.username, '')), '') as username
  into v_staff
  from public.support_staff ss
  join auth.users u on u.id = ss.user_id
  left join public.profiles p on p.id = ss.user_id
  where ss.user_id = p_user_id
    and ss.is_active = true
    and ss.role in ('support_manager', 'support_agent')
    and (u.banned_until is null or u.banned_until <= now())
  limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'id', v_staff.id,
    'user_id', v_staff.user_id,
    'role', v_staff.role,
    'is_active', v_staff.is_active,
    'email', v_staff.email,
    'full_name', v_staff.full_name,
    'username', v_staff.username,
    'created_at', v_staff.created_at,
    'updated_at', v_staff.updated_at,
    'permissions', case v_staff.role
      when 'support_manager' then jsonb_build_array(
        'support.dashboard.view',
        'support.tickets.view_assigned',
        'support.tickets.view_team',
        'support.tickets.assign',
        'support.tickets.reply',
        'support.tickets.internal_note',
        'support.tickets.change_status',
        'support.tickets.escalate',
        'support.students.view_limited',
        'support.team.view',
        'support.team.manage',
        'support.reports.view'
      )
      else jsonb_build_array(
        'support.dashboard.view',
        'support.tickets.view_assigned',
        'support.tickets.reply',
        'support.tickets.internal_note',
        'support.tickets.change_status',
        'support.tickets.escalate',
        'support.students.view_limited'
      )
    end
  );
end;
$function$;

-- ============================================================================
-- 6. Atomic Operational & Governance RPCs
-- ============================================================================
-- Deterministic Lock Order (prevents deadlocks across concurrent RPCs):
--   1. 'support-staff-management' (set_support_staff_role only)
--   2. 'support-staff-member:' || <user_id>::text in ascending uuid order
--   3. public.support_staff row lock (FOR UPDATE, set_support_staff_role only)
--   4. public.support_tickets row lock(s) (ORDER BY id FOR UPDATE)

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

  -- Lock both acting and target staff members in deterministic UUID order BEFORE
  -- validating membership/permissions or locking the ticket row.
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
  p_is_internal boolean default false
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
    created_at
  ) values (
    p_ticket_id,
    p_actor_id,
    'admin',
    v_actor_role,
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

  -- Customer notifications are strictly restricted to non-internal public replies.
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
    'ticket', to_jsonb(v_updated)
  );
end;
$function$;

create or replace function public.update_support_ticket_atomically(
  p_actor_id uuid,
  p_ticket_id uuid,
  p_status text default null,
  p_priority text default null,
  p_escalate boolean default null,
  p_escalation_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_actor_role text;
  v_can_view_team boolean;
  v_ticket public.support_tickets%rowtype;
  v_updated public.support_tickets%rowtype;
  v_now timestamptz := now();
  v_next_status text;
  v_next_priority text;
  v_next_escalated boolean;
  v_next_escalated_at timestamptz;
  v_next_escalated_by uuid;
  v_next_escalation_reason text;
  v_clean_reason text := nullif(btrim(coalesce(p_escalation_reason, '')), '');
  v_reopened_at timestamptz;
  v_reopened_count integer;
  v_resolved_at timestamptz;
  v_closed_at timestamptz;
  v_sla_hours integer;
  v_next_sla timestamptz;
  v_is_reopening boolean := false;
  v_escalation_event_id uuid;
begin
  if p_actor_id is null then
    raise exception 'Active support access required';
  end if;

  if p_ticket_id is null then
    raise exception 'Ticket identifier is required';
  end if;

  if p_status is null and p_priority is null and p_escalate is null then
    raise exception 'At least one ticket update field is required';
  end if;

  if p_status = 'escalated' and p_escalate = false then
    raise exception 'Conflicting status and escalation inputs: cannot mark escalated while clearing escalation';
  end if;

  if (p_escalate = true or p_status = 'escalated') and p_status in ('resolved', 'closed') then
    raise exception 'Conflicting status and escalation inputs: cannot resolve or close while escalating';
  end if;

  -- Lock acting staff member BEFORE validating active membership, role, or ticket row.
  perform pg_advisory_xact_lock(
    hashtextextended('support-staff-member:' || p_actor_id::text, 0)
  );

  if not public.is_active_support_staff(p_actor_id) then
    raise exception 'Active support access required';
  end if;

  if (p_status is not null or p_priority is not null)
     and not public.has_support_permission(p_actor_id, 'support.tickets.change_status') then
    raise exception 'Ticket status permission required';
  end if;

  if (p_escalate is not null or p_status = 'escalated')
     and not public.has_support_permission(p_actor_id, 'support.tickets.escalate') then
    raise exception 'Ticket escalation permission required';
  end if;

  select ss.role into v_actor_role
  from public.support_staff ss
  where ss.user_id = p_actor_id and ss.is_active = true;

  if v_actor_role is null then
    raise exception 'Active support access required';
  end if;

  v_can_view_team := public.has_support_permission(p_actor_id, 'support.tickets.view_team');

  select * into v_ticket
  from public.support_tickets
  where id = p_ticket_id
  for update;

  if not found then
    raise exception 'Support ticket not found';
  end if;

  if v_ticket.status not in ('open', 'in_progress', 'waiting_for_user', 'resolved', 'closed') then
    raise exception 'Unsupported current ticket status value';
  end if;

  if not v_can_view_team and v_ticket.assigned_to is distinct from p_actor_id then
    raise exception 'You do not have access to this ticket';
  end if;

  v_next_status := v_ticket.status;
  v_next_priority := v_ticket.priority;
  v_next_escalated := v_ticket.is_escalated;
  v_next_escalated_at := v_ticket.escalated_at;
  v_next_escalated_by := v_ticket.escalated_by;
  v_next_escalation_reason := v_ticket.escalation_reason;
  v_reopened_at := v_ticket.reopened_at;
  v_reopened_count := v_ticket.reopened_count;
  v_resolved_at := v_ticket.resolved_at;
  v_closed_at := v_ticket.closed_at;

  if p_status is not null then
    if p_status in ('open', 'in_progress', 'waiting_for_user', 'resolved', 'closed') then
      v_next_status := p_status;
    elsif p_status = 'waiting_for_student' then
      v_next_status := 'waiting_for_user';
    elsif p_status = 'assigned' then
      if v_ticket.assigned_to is null then
        raise exception 'Ticket must be assigned before marking as assigned';
      end if;
      if v_ticket.status in ('resolved', 'closed') then
        raise exception 'Use reopened status before moving a resolved or closed ticket back to assigned';
      end if;
      v_next_status := 'open';
    elsif p_status = 'reopened' then
      if v_ticket.status not in ('resolved', 'closed') then
        raise exception 'Only resolved or closed tickets can be reopened';
      end if;
      v_next_status := 'open';
    elsif p_status = 'escalated' then
      if v_ticket.status in ('resolved', 'closed') then
        raise exception 'Reopen resolved or closed tickets before escalating';
      end if;
    else
      raise exception 'Unsupported ticket status value';
    end if;

    -- Enforce complete allowed transition matrix in SQL, matching lib/support-portal-lifecycle.ts.
    if v_next_status is distinct from v_ticket.status then
      if v_ticket.status = 'closed' then
        if v_next_status = 'resolved' then
          raise exception 'Closed tickets cannot transition directly to resolved; reopen to open or in_progress first';
        end if;
        if v_next_status not in ('open', 'in_progress') then
          raise exception 'Reopen a closed ticket to Open or In Progress before setting other statuses';
        end if;
        if v_actor_role <> 'support_manager' then
          raise exception 'Only a support manager can reopen closed tickets';
        end if;
        v_is_reopening := true;
      elsif v_ticket.status = 'resolved' then
        if v_next_status not in ('open', 'in_progress', 'waiting_for_user', 'closed') then
          raise exception 'Transition from % to % is not permitted', v_ticket.status, v_next_status;
        end if;
        if v_next_status in ('open', 'in_progress', 'waiting_for_user') then
          v_is_reopening := true;
        end if;
      elsif v_ticket.status in ('open', 'in_progress', 'waiting_for_user') then
        if v_next_status not in ('open', 'in_progress', 'waiting_for_user', 'resolved', 'closed') then
          raise exception 'Transition from % to % is not permitted', v_ticket.status, v_next_status;
        end if;
      else
        raise exception 'Transition from % to % is not permitted', v_ticket.status, v_next_status;
      end if;
    end if;

    if v_next_status = 'closed' and v_actor_role <> 'support_manager' then
      raise exception 'Only a support manager can close tickets';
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

  if p_priority is not null then
    if p_priority not in ('low', 'normal', 'high', 'urgent') then
      raise exception 'Invalid ticket priority value';
    end if;
    if v_ticket.status = 'closed' and not v_is_reopening then
      raise exception 'Reopen closed tickets before changing priority';
    end if;
    v_next_priority := p_priority;
  end if;

  if p_escalate = true or p_status = 'escalated' then
    if v_ticket.status in ('resolved', 'closed') and not v_is_reopening then
      raise exception 'Reopen resolved or closed tickets before escalating';
    end if;
    if v_clean_reason is null and not v_ticket.is_escalated then
      raise exception 'An escalation reason is required';
    end if;
    if v_clean_reason is not null and char_length(v_clean_reason) > 500 then
      raise exception 'Escalation reason must be 500 characters or fewer';
    end if;
    v_next_escalated := true;
    v_next_escalated_at := coalesce(v_ticket.escalated_at, v_now);
    v_next_escalated_by := coalesce(v_ticket.escalated_by, p_actor_id);
    v_next_escalation_reason := coalesce(v_clean_reason, v_ticket.escalation_reason);
  elsif p_escalate = false then
    if v_actor_role <> 'support_manager' then
      raise exception 'Only a support manager can clear ticket escalation';
    end if;
    v_next_escalated := false;
    v_next_escalated_at := null;
    v_next_escalated_by := null;
    v_next_escalation_reason := null;
  end if;

  if v_next_escalated and v_next_status in ('resolved', 'closed') then
    raise exception 'Clear escalation before resolving or closing an escalated ticket';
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
    is_escalated = v_next_escalated,
    escalated_at = v_next_escalated_at,
    escalated_by = v_next_escalated_by,
    escalation_reason = v_next_escalation_reason,
    resolved_at = v_resolved_at,
    closed_at = v_closed_at,
    reopened_at = v_reopened_at,
    reopened_count = v_reopened_count,
    sla_due_at = case
      when p_priority is not null and v_ticket.priority is distinct from v_next_priority then v_next_sla
      else coalesce(v_ticket.sla_due_at, v_next_sla)
    end,
    updated_at = v_now
  where id = p_ticket_id
  returning * into v_updated;

  if v_ticket.status is distinct from v_next_status or v_is_reopening then
    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_actor_id,
      v_actor_role,
      case
        when v_is_reopening then 'reopened'
        when v_next_status = 'resolved' then 'resolved'
        when v_next_status = 'closed' then 'closed'
        else 'status_changed'
      end,
      jsonb_build_object(
        'previous_status', v_ticket.status,
        'new_status', v_next_status,
        'requested_status', p_status
      ),
      v_now
    );
  end if;

  if v_ticket.priority is distinct from v_next_priority then
    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_actor_id,
      v_actor_role,
      'priority_changed',
      jsonb_build_object(
        'previous_priority', v_ticket.priority,
        'new_priority', v_next_priority
      ),
      v_now
    );
  end if;

  if v_ticket.is_escalated is distinct from v_next_escalated then
    insert into public.support_ticket_events (
      ticket_id, actor_id, actor_type, event_type, metadata, created_at
    ) values (
      p_ticket_id,
      p_actor_id,
      v_actor_role,
      case when v_next_escalated then 'escalated' else 'escalation_cleared' end,
      jsonb_build_object('reason', coalesce(v_next_escalation_reason, v_clean_reason)),
      v_now
    )
    returning id into v_escalation_event_id;

    if v_next_escalated then
      insert into public.support_notifications (
        recipient_user_id, recipient_kind, ticket_id, notification_type, source_event_key, title, created_at
      )
      select
        ss.user_id,
        'staff',
        p_ticket_id,
        'ticket_escalated',
        'event:' || v_escalation_event_id::text,
        left('Ticket escalated: ' || coalesce(v_updated.subject, 'Support request'), 240),
        v_now
      from public.support_staff ss
      join auth.users u on u.id = ss.user_id
      where ss.role = 'support_manager'
        and ss.is_active = true
        and (u.banned_until is null or u.banned_until <= v_now)
        and ss.user_id <> p_actor_id
      on conflict (recipient_user_id, notification_type, source_event_key)
      where source_event_key is not null do nothing;
    end if;
  end if;

  insert into public.support_audit_logs (
    actor_id, actor_role, action, target_type, target_id, metadata, created_at
  ) values (
    p_actor_id,
    v_actor_role,
    case
      when v_ticket.is_escalated is distinct from v_next_escalated and v_next_escalated then 'support_ticket.escalated'
      when v_ticket.is_escalated is distinct from v_next_escalated and not v_next_escalated then 'support_ticket.escalation_cleared'
      else 'support_ticket.updated'
    end,
    'support_ticket',
    p_ticket_id::text,
    jsonb_build_object(
      'previous_status', v_ticket.status,
      'new_status', v_next_status,
      'previous_priority', v_ticket.priority,
      'new_priority', v_next_priority,
      'is_escalated', v_next_escalated
    ),
    v_now
  );

  return jsonb_build_object('ticket', to_jsonb(v_updated));
end;
$function$;

create or replace function public.set_support_staff_role(
  p_actor_id uuid,
  p_target_user_id uuid,
  p_role text,
  p_is_active boolean default true,
  p_reassign_to uuid default null,
  p_unassign_active_tickets boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_lock_user_id uuid;
  v_is_support_manager boolean;
  v_is_super_admin boolean;
  v_actor_role text;
  v_previous_role text;
  v_previous_active boolean;
  v_previous_deactivated_at timestamptz;
  v_active_managers bigint;
  v_target_banned_until timestamptz;
  v_now timestamptz := now();
  v_staff public.support_staff%rowtype;
  v_active_tickets uuid[];
  v_active_ticket_count integer := 0;
  v_reassigned_count integer := 0;
  v_unassigned_count integer := 0;
begin
  if p_actor_id is null then
    raise exception 'Actor identifier is required';
  end if;

  if p_target_user_id is null
     or p_role is null
     or p_role not in ('support_manager', 'support_agent')
     or p_is_active is null
     or p_unassign_active_tickets is null then
    raise exception 'Invalid support staff assignment';
  end if;

  if p_reassign_to is not null and p_unassign_active_tickets = true then
    raise exception 'Choose either a replacement assignee or explicit ticket unassignment';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('support-staff-management', 0));

  -- Acquire per-staff member locks (including p_actor_id) in deterministic UUID
  -- order BEFORE validating actor permissions, active status, or active tickets.
  for v_lock_user_id in
    select distinct u
    from unnest(array[
      p_actor_id,
      p_target_user_id,
      case when p_is_active = false then p_reassign_to else null end
    ]) as t(u)
    where u is not null
    order by u
  loop
    perform pg_advisory_xact_lock(
      hashtextextended('support-staff-member:' || v_lock_user_id::text, 0)
    );
  end loop;

  v_is_support_manager := public.has_support_permission(p_actor_id, 'support.team.manage');
  v_is_super_admin := public.has_admin_permission(p_actor_id, 'admins.manage');

  if not v_is_support_manager and not v_is_super_admin then
    raise exception 'Support team manager or super admin permission required';
  end if;

  v_actor_role := case
    when v_is_support_manager then 'support_manager'
    else 'super_admin'
  end;

  select u.banned_until
  into v_target_banned_until
  from auth.users u
  where u.id = p_target_user_id;

  if not found then
    raise exception 'Target user does not exist';
  end if;

  if p_is_active and v_target_banned_until is not null and v_target_banned_until > v_now then
    raise exception 'Cannot activate a banned authentication account for support access';
  end if;

  select ss.role, ss.is_active, ss.deactivated_at
  into v_previous_role, v_previous_active, v_previous_deactivated_at
  from public.support_staff ss
  where ss.user_id = p_target_user_id
  for update;

  if v_previous_role = 'support_manager'
     and v_previous_active = true
     and (p_role <> 'support_manager' or p_is_active = false) then
    select count(*)
    into v_active_managers
    from public.support_staff
    where role = 'support_manager'
      and is_active = true;

    if v_active_managers <= 1 then
      raise exception 'At least one active support manager must remain';
    end if;
  end if;

  -- Validate replacement staff under lock and lock any active tickets using a
  -- MATERIALIZED CTE (FOR UPDATE is illegal in the same SELECT as aggregates).
  if p_is_active = false then
    if p_reassign_to is not null then
      if p_reassign_to = p_target_user_id then
        raise exception 'Replacement assignee must be another active support staff member';
      end if;
      if not public.is_active_support_staff(p_reassign_to) then
        raise exception 'Replacement assignee must be an active support staff member';
      end if;
    end if;

    with locked_tickets as materialized (
      select id
      from public.support_tickets
      where assigned_to = p_target_user_id
        and status in ('open', 'in_progress', 'waiting_for_user')
      order by id
      for update
    )
    select coalesce(array_agg(id order by id), '{}'::uuid[]), count(*)::integer
    into v_active_tickets, v_active_ticket_count
    from locked_tickets;

    if v_active_ticket_count > 0 and p_reassign_to is null and not p_unassign_active_tickets then
      raise exception 'Active assigned tickets must be reassigned to an active support staff member or explicitly unassigned before deactivation';
    end if;
  end if;

  -- Upsert support_staff membership only. Never ban or mutate auth.users.banned_until.
  insert into public.support_staff (
    user_id, role, is_active, invited_by, deactivated_at, created_at, updated_at
  ) values (
    p_target_user_id,
    p_role,
    p_is_active,
    p_actor_id,
    case when p_is_active then null else v_now end,
    v_now,
    v_now
  )
  on conflict (user_id) do update
    set role = excluded.role,
        is_active = excluded.is_active,
        deactivated_at = case
          when excluded.is_active then null
          else coalesce(public.support_staff.deactivated_at, v_now)
        end,
        updated_at = v_now
  returning * into v_staff;

  if p_is_active = false and v_active_ticket_count > 0 then
    if p_reassign_to is not null then
      update public.support_tickets
      set
        assigned_to = p_reassign_to,
        assigned_at = v_now,
        updated_at = v_now
      where id = any(v_active_tickets);

      v_reassigned_count := v_active_ticket_count;

      insert into public.support_ticket_assignment_history (
        ticket_id, previous_assignee, new_assignee, assigned_by, reason, created_at
      )
      select
        tid,
        p_target_user_id,
        p_reassign_to,
        p_actor_id,
        'Bulk reassignment on support staff deactivation',
        v_now
      from unnest(v_active_tickets) as tid;

      insert into public.support_ticket_events (
        ticket_id, actor_id, actor_type, event_type, metadata, created_at
      )
      select
        tid,
        p_actor_id,
        case when v_is_support_manager then 'support_manager' else 'admin' end,
        'assigned',
        jsonb_build_object(
          'previous_assignee', p_target_user_id,
          'new_assignee', p_reassign_to,
          'reason', 'Bulk reassignment on support staff deactivation'
        ),
        v_now
      from unnest(v_active_tickets) as tid;

      if p_reassign_to <> p_actor_id then
        insert into public.support_notifications (
          recipient_user_id, recipient_kind, ticket_id, notification_type, source_event_key, title, created_at
        )
        select
          p_reassign_to,
          'staff',
          t.id,
          'ticket_reassigned',
          'deactivation_reassign:' || t.id::text || ':' || v_now::text,
          left('Ticket reassigned: ' || coalesce(t.subject, 'Support request'), 240),
          v_now
        from public.support_tickets t
        where t.id = any(v_active_tickets)
        on conflict (recipient_user_id, notification_type, source_event_key)
        where source_event_key is not null do nothing;
      end if;
    elsif p_unassign_active_tickets then
      update public.support_tickets
      set
        assigned_to = null,
        assigned_at = null,
        updated_at = v_now
      where id = any(v_active_tickets);

      v_unassigned_count := v_active_ticket_count;

      insert into public.support_ticket_assignment_history (
        ticket_id, previous_assignee, new_assignee, assigned_by, reason, created_at
      )
      select
        tid,
        p_target_user_id,
        null,
        p_actor_id,
        'Unassigned on support staff deactivation',
        v_now
      from unnest(v_active_tickets) as tid;

      insert into public.support_ticket_events (
        ticket_id, actor_id, actor_type, event_type, metadata, created_at
      )
      select
        tid,
        p_actor_id,
        case when v_is_support_manager then 'support_manager' else 'admin' end,
        'unassigned',
        jsonb_build_object(
          'previous_assignee', p_target_user_id,
          'new_assignee', null,
          'reason', 'Unassigned on support staff deactivation'
        ),
        v_now
      from unnest(v_active_tickets) as tid;
    end if;
  end if;

  insert into public.support_audit_logs (
    actor_id, actor_role, action, target_type, target_id, metadata, created_at
  ) values (
    p_actor_id,
    v_actor_role,
    case when v_previous_role is null then 'support_staff.created' else 'support_staff.updated' end,
    'support_staff',
    p_target_user_id::text,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'previous_role', v_previous_role,
      'previous_is_active', v_previous_active,
      'role', p_role,
      'is_active', p_is_active,
      'reassign_to', p_reassign_to,
      'unassign_active_tickets', p_unassign_active_tickets,
      'reassigned_count', v_reassigned_count,
      'unassigned_count', v_unassigned_count
    ),
    v_now
  );

  if not v_is_support_manager and v_is_super_admin then
    insert into public.admin_audit_logs (
      admin_user_id, action, target_type, target_id, metadata
    ) values (
      p_actor_id,
      case when v_previous_role is null then 'support_staff.created' else 'support_staff.updated' end,
      'support_staff',
      p_target_user_id,
      jsonb_build_object(
        'role', p_role,
        'is_active', p_is_active,
        'reassign_to', p_reassign_to,
        'unassign_active_tickets', p_unassign_active_tickets,
        'reassigned_count', v_reassigned_count,
        'unassigned_count', v_unassigned_count
      )
    );
  end if;

  return jsonb_build_object(
    'staff', to_jsonb(v_staff),
    'reassigned_count', v_reassigned_count,
    'unassigned_count', v_unassigned_count
  );
end;
$function$;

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
begin
  if p_customer_id is null or p_ticket_id is null then
    raise exception 'Support request not found';
  end if;

  if char_length(v_clean_body) < 1 or char_length(v_clean_body) > 5000 then
    raise exception 'Message must be between 1 and 5000 characters';
  end if;

  -- Acquire only Level 4 ticket row lock so this serializes cleanly with
  -- set_support_staff_role bulk deactivation without ever reversing lock order.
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

  -- Notify the active assigned support staff member (who owns the ticket),
  -- or active support managers when unassigned / assignee is inactive
  -- (agents lack unassigned visibility under support.tickets.view_assigned).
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
      and ss.user_id <> p_customer_id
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

-- ============================================================================
-- 7. Strict Function Execution Privileges (service_role only)
-- ============================================================================

revoke all on function public.is_active_support_staff(uuid) from public, anon, authenticated;
revoke all on function public.has_support_permission(uuid, text) from public, anon, authenticated;
revoke all on function public.get_support_staff_context(uuid) from public, anon, authenticated;
revoke all on function public.assign_support_ticket_atomically(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.reply_support_ticket_atomically(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.reply_customer_support_ticket_atomically(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.update_support_ticket_atomically(uuid, uuid, text, text, boolean, text) from public, anon, authenticated;
revoke all on function public.set_support_staff_role(uuid, uuid, text, boolean, uuid, boolean) from public, anon, authenticated;

grant execute on function public.is_active_support_staff(uuid) to service_role;
grant execute on function public.has_support_permission(uuid, text) to service_role;
grant execute on function public.get_support_staff_context(uuid) to service_role;
grant execute on function public.assign_support_ticket_atomically(uuid, uuid, uuid, text) to service_role;
grant execute on function public.reply_support_ticket_atomically(uuid, uuid, text, boolean) to service_role;
grant execute on function public.reply_customer_support_ticket_atomically(uuid, uuid, text) to service_role;
grant execute on function public.update_support_ticket_atomically(uuid, uuid, text, text, boolean, text) to service_role;
grant execute on function public.set_support_staff_role(uuid, uuid, text, boolean, uuid, boolean) to service_role;

comment on table public.support_staff is
  'Support Team portal membership (support_manager, support_agent), isolated from public.admin_roles.';
comment on function public.set_support_staff_role(uuid, uuid, text, boolean, uuid, boolean) is
  'Requires active support.team.manage or super_admin admins.manage; requires ticket reassignment or explicit unassignment when active tickets exist and never mutates auth.users ban state.';
