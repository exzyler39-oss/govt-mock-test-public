-- Notification System Phase 1A: Central Notification Foundation & Safe Support Bridge
-- Additive forward migration ONLY. Preserves all existing public.support_notifications
-- constraints, RPCs, indexes, and staff workflow behavior without alteration.
-- Do NOT execute automatically against production without explicit approval.

-- ============================================================================
-- 1. Central Platform Notifications Table (public.notifications)
-- ============================================================================

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  notification_type text not null,
  title text not null,
  body text not null default '',
  action_url text,
  source_event_key text,
  metadata jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint notifications_category_check
    check (
      char_length(btrim(category)) between 1 and 64
      and category ~ '^[a-z][a-z0-9_]*$'
    ),
  constraint notifications_type_check
    check (
      char_length(btrim(notification_type)) between 1 and 80
      and notification_type ~ '^[a-z][a-z0-9_]*$'
    ),
  constraint notifications_title_check
    check (char_length(btrim(title)) between 1 and 240),
  constraint notifications_body_check
    check (char_length(body) <= 2000),
  constraint notifications_action_url_check
    check (
      action_url is null
      or (
        char_length(btrim(action_url)) between 1 and 500
        and action_url ~ '^/([^/]|$)'
      )
    ),
  constraint notifications_source_event_key_check
    check (
      source_event_key is null
      or char_length(btrim(source_event_key)) between 1 and 255
    ),
  constraint notifications_metadata_object_check
    check (jsonb_typeof(metadata) = 'object'),
  constraint notifications_read_state_check
    check (
      (is_read = false and read_at is null)
      or (is_read = true and read_at is not null)
    )
);

-- Recipient timeline index for inbox pagination.
create index if not exists notifications_recipient_created_idx
  on public.notifications (recipient_user_id, created_at desc, id desc);

-- Recipient unread index for unread filtering and fast unread count queries.
create index if not exists notifications_recipient_unread_idx
  on public.notifications (recipient_user_id, is_read, created_at desc, id desc);

-- Idempotency index preventing duplicate event delivery per recipient.
create unique index if not exists notifications_recipient_source_event_uidx
  on public.notifications (recipient_user_id, source_event_key)
  where source_event_key is not null;

-- ============================================================================
-- 2. Strict Row Level Security & Table Privileges (service_role only)
-- ============================================================================
-- All reads and mutations are mediated strictly by server APIs via service_role
-- after authenticating the Supabase Auth session and scoping to user.id.

alter table public.notifications enable row level security;

revoke all on table public.notifications from public, anon, authenticated;
grant all on table public.notifications to service_role;

comment on table public.notifications is
  'Centralized platform notification inbox scoped strictly to authenticated server APIs via service_role.';

-- ============================================================================
-- 3. Additive Bridge: Customer Public Support Replies -> public.notifications
-- ============================================================================
-- Forwards ONLY support_notifications rows where recipient_kind = 'customer'
-- AND notification_type = 'support_replied'. Never modifies support_notifications,
-- never forwards internal notes or staff alerts, and validates ticket ownership.

create or replace function public.forward_customer_support_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_ticket_user_id uuid;
  v_clean_source_key text := nullif(btrim(coalesce(new.source_event_key, '')), '');
  v_message_id uuid;
  v_message_ticket_id uuid;
  v_message_is_internal boolean;
  v_message_sender_type text;
  v_canonical_message_key text;
  v_unified_source_key text;
begin
  -- Guard strictly to customer-facing public support replies.
  if new.recipient_kind is distinct from 'customer'
     or new.notification_type is distinct from 'support_replied' then
    return new;
  end if;

  if new.recipient_user_id is null or new.ticket_id is null then
    return new;
  end if;

  -- Confirm recipient_user_id owns the referenced support ticket.
  select st.user_id
  into v_ticket_user_id
  from public.support_tickets st
  where st.id = new.ticket_id;

  if not found or v_ticket_user_id is null or v_ticket_user_id is distinct from new.recipient_user_id then
    return new;
  end if;

  -- Fail closed unless source_event_key strictly references a public admin support message.
  if v_clean_source_key is null
     or v_clean_source_key !~* '^message:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return new;
  end if;

  v_message_id := substring(v_clean_source_key from 9)::uuid;

  select stm.ticket_id, stm.is_internal, stm.sender_type
  into v_message_ticket_id, v_message_is_internal, v_message_sender_type
  from public.support_ticket_messages stm
  where stm.id = v_message_id;

  if not found
     or v_message_is_internal is distinct from false
     or v_message_ticket_id is distinct from new.ticket_id
     or v_message_sender_type is distinct from 'admin' then
    return new;
  end if;

  v_canonical_message_key := 'message:' || lower(v_message_id::text);
  v_unified_source_key :=
    'support_replied:' ||
    lower(new.ticket_id::text) ||
    ':' ||
    v_canonical_message_key;

  insert into public.notifications (
    recipient_user_id,
    category,
    notification_type,
    title,
    body,
    action_url,
    source_event_key,
    metadata,
    created_at
  ) values (
    new.recipient_user_id,
    'support',
    'support_replied',
    left(btrim(new.title), 240),
    'The support team replied to your ticket.',
    '/dashboard?supportTicket=' || lower(new.ticket_id::text),
    v_unified_source_key,
    jsonb_build_object(
      'ticket_id', new.ticket_id,
      'support_notification_id', new.id,
      'support_source_event_key', v_canonical_message_key
    ),
    coalesce(new.created_at, now())
  )
  on conflict (recipient_user_id, source_event_key)
  where source_event_key is not null do nothing;

  return new;
end;
$function$;

revoke all on function public.forward_customer_support_notification() from public, anon, authenticated;

create trigger forward_customer_support_notification_trigger
  after insert on public.support_notifications
  for each row
  when (
    new.recipient_kind = 'customer'
    and new.notification_type = 'support_replied'
  )
  execute function public.forward_customer_support_notification();

comment on function public.forward_customer_support_notification() is
  'Forwards committed customer support_replied rows from public.support_notifications into public.notifications with ticket-ownership validation and source_event_key idempotency.';
