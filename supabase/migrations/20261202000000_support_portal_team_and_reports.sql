-- Phase 2F: Support Portal Team Management & Aggregate Reports.
-- Additive, backward-compatible migration. Reuses public.support_staff,
-- public.has_support_permission(), and public.set_support_staff_role().
-- All new functions execute strictly under service_role and return zero
-- customer/student PII, ticket subjects, or message bodies.
-- Do NOT execute automatically on production without explicit approval.

-- ============================================================================
-- 1. Support Team Overview & Recent Staff Audit Logs (service_role only)
-- ============================================================================

create or replace function public.list_support_team_overview(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_now timestamptz := now();
  v_staff jsonb := '[]'::jsonb;
  v_audit_logs jsonb := '[]'::jsonb;
begin
  if p_actor_id is null
     or not public.has_support_permission(p_actor_id, 'support.team.view') then
    raise exception 'Support team permission required';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', row_data.id,
        'user_id', row_data.user_id,
        'role', row_data.role,
        'is_active', row_data.is_active,
        'is_banned', row_data.is_banned,
        'email', row_data.email,
        'full_name', row_data.full_name,
        'username', row_data.username,
        'invited_by', row_data.invited_by,
        'deactivated_at', row_data.deactivated_at,
        'created_at', row_data.created_at,
        'updated_at', row_data.updated_at,
        'active_ticket_count', row_data.active_ticket_count,
        'escalated_ticket_count', row_data.escalated_ticket_count,
        'overdue_ticket_count', row_data.overdue_ticket_count,
        'total_assigned_count', row_data.total_assigned_count,
        'resolved_ticket_count', row_data.resolved_ticket_count
      )
      order by
        row_data.is_active desc,
        case row_data.role when 'support_manager' then 0 else 1 end asc,
        row_data.created_at asc
    ),
    '[]'::jsonb
  )
  into v_staff
  from (
    select
      ss.id,
      ss.user_id,
      ss.role,
      ss.is_active,
      (u.banned_until is not null and u.banned_until > v_now) as is_banned,
      u.email,
      coalesce(
        nullif(btrim(p.full_name), ''),
        nullif(btrim(u.raw_user_meta_data ->> 'full_name'), '')
      ) as full_name,
      nullif(btrim(coalesce(p.username, '')), '') as username,
      ss.invited_by,
      ss.deactivated_at,
      ss.created_at,
      ss.updated_at,
      coalesce(counts.active_ticket_count, 0) as active_ticket_count,
      coalesce(counts.escalated_ticket_count, 0) as escalated_ticket_count,
      coalesce(counts.overdue_ticket_count, 0) as overdue_ticket_count,
      coalesce(counts.total_assigned_count, 0) as total_assigned_count,
      coalesce(counts.resolved_ticket_count, 0) as resolved_ticket_count
    from public.support_staff ss
    join auth.users u on u.id = ss.user_id
    left join public.profiles p on p.id = ss.user_id
    left join lateral (
      select
        count(*) filter (
          where st.status in ('open', 'in_progress', 'waiting_for_user')
        )::integer as active_ticket_count,
        count(*) filter (
          where st.status in ('open', 'in_progress', 'waiting_for_user')
            and st.is_escalated = true
        )::integer as escalated_ticket_count,
        count(*) filter (
          where st.status in ('open', 'in_progress', 'waiting_for_user')
            and st.sla_due_at is not null
            and st.sla_due_at <= v_now
        )::integer as overdue_ticket_count,
        count(*)::integer as total_assigned_count,
        count(*) filter (
          where st.status in ('resolved', 'closed')
        )::integer as resolved_ticket_count
      from public.support_tickets st
      where st.assigned_to = ss.user_id
    ) counts on true
  ) row_data;

  -- Include only staff management audit logs (never ticket subjects/customer rows).
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', log_row.id,
        'actor_id', log_row.actor_id,
        'actor_role', log_row.actor_role,
        'actor_name', log_row.actor_name,
        'action', log_row.action,
        'target_id', log_row.target_id,
        'target_name', log_row.target_name,
        'metadata', log_row.metadata,
        'created_at', log_row.created_at
      )
      order by log_row.created_at desc
    ),
    '[]'::jsonb
  )
  into v_audit_logs
  from (
    select
      sal.id,
      sal.actor_id,
      sal.actor_role,
      coalesce(
        nullif(btrim(actor_profile.full_name), ''),
        actor_user.email,
        'Staff ' || left(sal.actor_id::text, 8)
      ) as actor_name,
      sal.action,
      sal.target_id,
      coalesce(
        nullif(btrim(target_profile.full_name), ''),
        target_user.email,
        case when sal.target_id is not null then 'Staff ' || left(sal.target_id, 8) else 'Staff' end
      ) as target_name,
      sal.metadata,
      sal.created_at
    from public.support_audit_logs sal
    left join auth.users actor_user on actor_user.id = sal.actor_id
    left join public.profiles actor_profile on actor_profile.id = sal.actor_id
    left join public.support_staff target_staff
      on target_staff.user_id::text = sal.target_id
    left join auth.users target_user
      on target_user.id = target_staff.user_id
    left join public.profiles target_profile
      on target_profile.id = target_staff.user_id
    where sal.target_type = 'support_staff'
    order by sal.created_at desc
    limit 30
  ) log_row;

  return jsonb_build_object(
    'staff', v_staff,
    'audit_logs', v_audit_logs
  );
end;
$function$;

-- ============================================================================
-- 2. Exact-Match Server-Side Staff Candidate Lookup (never lists students)
-- ============================================================================

create or replace function public.find_support_staff_candidate_by_email(
  p_actor_id uuid,
  p_email text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_clean_email text := lower(btrim(coalesce(p_email, '')));
  v_now timestamptz := now();
  v_candidate record;
begin
  if p_actor_id is null
     or not public.has_support_permission(p_actor_id, 'support.team.manage') then
    raise exception 'Support team management permission required';
  end if;

  if v_clean_email = ''
     or char_length(v_clean_email) > 320
     or position('@' in v_clean_email) < 2 then
    raise exception 'Enter a valid account email address';
  end if;

  select
    u.id as user_id,
    (u.banned_until is not null and u.banned_until > v_now) as is_banned,
    ss.role as existing_role,
    ss.is_active as existing_is_active
  into v_candidate
  from auth.users u
  left join public.support_staff ss on ss.user_id = u.id
  where lower(u.email) = v_clean_email
  limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'user_id', v_candidate.user_id,
    'is_banned', v_candidate.is_banned,
    'existing_role', v_candidate.existing_role,
    'existing_is_active', v_candidate.existing_is_active
  );
end;
$function$;

-- ============================================================================
-- 3. Aggregate Support Portal Performance & SLA Reports (no customer PII)
-- ============================================================================

create or replace function public.get_support_portal_reports(
  p_actor_id uuid,
  p_start_at timestamptz default null,
  p_end_at timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_now timestamptz := now();
  v_summary jsonb;
  v_agents jsonb := '[]'::jsonb;
  v_unassigned jsonb;
  v_other_assigned jsonb;
  v_by_status jsonb := '[]'::jsonb;
  v_by_priority jsonb := '[]'::jsonb;
  v_by_category jsonb := '[]'::jsonb;
begin
  if p_actor_id is null
     or not public.has_support_permission(p_actor_id, 'support.reports.view') then
    raise exception 'Support reports permission required';
  end if;

  if p_start_at is not null and p_end_at is not null and p_start_at > p_end_at then
    raise exception 'Report start date must not be after end date';
  end if;

  if p_start_at is not null and p_end_at is not null
     and (p_end_at - p_start_at) > interval '366 days' then
    raise exception 'Report date range must be 366 days or fewer';
  end if;

  with filtered as (
    select
      st.id,
      st.assigned_to,
      st.status,
      st.priority,
      st.category,
      st.is_escalated,
      st.sla_due_at,
      st.first_responded_at,
      st.resolved_at,
      st.closed_at,
      coalesce(st.resolved_at, st.closed_at) as completed_at,
      st.reopened_count,
      st.created_at
    from public.support_tickets st
    where (p_start_at is null or st.created_at >= p_start_at)
      and (p_end_at is null or st.created_at <= p_end_at)
  )
  select jsonb_build_object(
    'total_tickets', count(*)::integer,
    'active_tickets', count(*) filter (
      where status in ('open', 'in_progress', 'waiting_for_user')
    )::integer,
    'open_tickets', count(*) filter (where status = 'open')::integer,
    'in_progress_tickets', count(*) filter (where status = 'in_progress')::integer,
    'waiting_for_user_tickets', count(*) filter (where status = 'waiting_for_user')::integer,
    'resolved_tickets', count(*) filter (where status = 'resolved')::integer,
    'closed_tickets', count(*) filter (where status = 'closed')::integer,
    'unassigned_tickets', count(*) filter (where assigned_to is null)::integer,
    'escalated_tickets', count(*) filter (where is_escalated = true)::integer,
    'reopened_tickets', count(*) filter (where reopened_count > 0)::integer,
    'total_reopen_events', coalesce(sum(reopened_count), 0)::integer,
    'overdue_active_tickets', count(*) filter (
      where status in ('open', 'in_progress', 'waiting_for_user')
        and sla_due_at is not null
        and sla_due_at <= v_now
    )::integer,
    'unscheduled_sla_tickets', count(*) filter (where sla_due_at is null)::integer,
    'sla_tracked_completed_tickets', count(*) filter (
      where status in ('resolved', 'closed')
        and sla_due_at is not null
        and completed_at is not null
    )::integer,
    'sla_met_tickets', count(*) filter (
      where status in ('resolved', 'closed')
        and sla_due_at is not null
        and completed_at is not null
        and completed_at <= sla_due_at
    )::integer,
    'sla_breached_tickets', count(*) filter (
      where status in ('resolved', 'closed')
        and sla_due_at is not null
        and completed_at is not null
        and completed_at > sla_due_at
    )::integer,
    'sla_compliance_percent', round(
      (
        count(*) filter (
          where status in ('resolved', 'closed')
            and sla_due_at is not null
            and completed_at is not null
            and completed_at <= sla_due_at
        ) * 100.0
      ) / nullif(
        count(*) filter (
          where status in ('resolved', 'closed')
            and sla_due_at is not null
            and completed_at is not null
        ),
        0
      ),
      1
    ),
    'avg_first_response_minutes', round(
      avg(extract(epoch from (first_responded_at - created_at)) / 60.0) filter (
        where first_responded_at is not null and first_responded_at >= created_at
      )::numeric,
      1
    ),
    'avg_resolution_minutes', round(
      avg(extract(epoch from (completed_at - created_at)) / 60.0) filter (
        where status in ('resolved', 'closed')
          and completed_at is not null
          and completed_at >= created_at
      )::numeric,
      1
    )
  )
  into v_summary
  from filtered;

  with filtered as (
    select
      st.assigned_to,
      st.status,
      st.is_escalated,
      st.sla_due_at,
      st.first_responded_at,
      coalesce(st.resolved_at, st.closed_at) as completed_at,
      st.reopened_count,
      st.created_at
    from public.support_tickets st
    where (p_start_at is null or st.created_at >= p_start_at)
      and (p_end_at is null or st.created_at <= p_end_at)
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'user_id', agent_row.user_id,
        'role', agent_row.role,
        'is_active', agent_row.is_active,
        'display_name', agent_row.display_name,
        'username', agent_row.username,
        'total_tickets', agent_row.total_tickets,
        'active_tickets', agent_row.active_tickets,
        'open_tickets', agent_row.open_tickets,
        'in_progress_tickets', agent_row.in_progress_tickets,
        'waiting_for_user_tickets', agent_row.waiting_for_user_tickets,
        'resolved_tickets', agent_row.resolved_tickets,
        'closed_tickets', agent_row.closed_tickets,
        'escalated_tickets', agent_row.escalated_tickets,
        'overdue_tickets', agent_row.overdue_tickets,
        'reopened_tickets', agent_row.reopened_tickets,
        'sla_tracked_completed_tickets', agent_row.sla_tracked_completed_tickets,
        'sla_met_tickets', agent_row.sla_met_tickets,
        'sla_breached_tickets', agent_row.sla_breached_tickets,
        'sla_compliance_percent', agent_row.sla_compliance_percent,
        'avg_first_response_minutes', agent_row.avg_first_response_minutes,
        'avg_resolution_minutes', agent_row.avg_resolution_minutes
      )
      order by agent_row.is_active desc, agent_row.active_tickets desc, agent_row.total_tickets desc, agent_row.display_name asc
    ),
    '[]'::jsonb
  )
  into v_agents
  from (
    select
      ss.user_id,
      ss.role,
      ss.is_active,
      coalesce(
        nullif(btrim(p.full_name), ''),
        case when nullif(btrim(coalesce(p.username, '')), '') is not null then '@' || btrim(p.username) else null end,
        'Staff ' || left(ss.user_id::text, 8)
      ) as display_name,
      nullif(btrim(coalesce(p.username, '')), '') as username,
      count(f.*)::integer as total_tickets,
      count(f.*) filter (
        where f.status in ('open', 'in_progress', 'waiting_for_user')
      )::integer as active_tickets,
      count(f.*) filter (where f.status = 'open')::integer as open_tickets,
      count(f.*) filter (where f.status = 'in_progress')::integer as in_progress_tickets,
      count(f.*) filter (where f.status = 'waiting_for_user')::integer as waiting_for_user_tickets,
      count(f.*) filter (where f.status = 'resolved')::integer as resolved_tickets,
      count(f.*) filter (where f.status = 'closed')::integer as closed_tickets,
      count(f.*) filter (where f.is_escalated = true)::integer as escalated_tickets,
      count(f.*) filter (
        where f.status in ('open', 'in_progress', 'waiting_for_user')
          and f.sla_due_at is not null
          and f.sla_due_at <= v_now
      )::integer as overdue_tickets,
      count(f.*) filter (where f.reopened_count > 0)::integer as reopened_tickets,
      count(f.*) filter (
        where f.status in ('resolved', 'closed')
          and f.sla_due_at is not null
          and f.completed_at is not null
      )::integer as sla_tracked_completed_tickets,
      count(f.*) filter (
        where f.status in ('resolved', 'closed')
          and f.sla_due_at is not null
          and f.completed_at is not null
          and f.completed_at <= f.sla_due_at
      )::integer as sla_met_tickets,
      count(f.*) filter (
        where f.status in ('resolved', 'closed')
          and f.sla_due_at is not null
          and f.completed_at is not null
          and f.completed_at > f.sla_due_at
      )::integer as sla_breached_tickets,
      round(
        (
          count(f.*) filter (
            where f.status in ('resolved', 'closed')
              and f.sla_due_at is not null
              and f.completed_at is not null
              and f.completed_at <= f.sla_due_at
          ) * 100.0
        ) / nullif(
          count(f.*) filter (
            where f.status in ('resolved', 'closed')
              and f.sla_due_at is not null
              and f.completed_at is not null
          ),
          0
        ),
        1
      ) as sla_compliance_percent,
      round(
        avg(extract(epoch from (f.first_responded_at - f.created_at)) / 60.0) filter (
          where f.first_responded_at is not null and f.first_responded_at >= f.created_at
        )::numeric,
        1
      ) as avg_first_response_minutes,
      round(
        avg(extract(epoch from (f.completed_at - f.created_at)) / 60.0) filter (
          where f.status in ('resolved', 'closed')
            and f.completed_at is not null
            and f.completed_at >= f.created_at
        )::numeric,
        1
      ) as avg_resolution_minutes
    from public.support_staff ss
    left join public.profiles p on p.id = ss.user_id
    left join filtered f on f.assigned_to = ss.user_id
    group by ss.user_id, ss.role, ss.is_active, p.full_name, p.username
  ) agent_row;

  with filtered as (
    select
      st.status,
      st.is_escalated,
      st.sla_due_at,
      st.reopened_count
    from public.support_tickets st
    where st.assigned_to is null
      and (p_start_at is null or st.created_at >= p_start_at)
      and (p_end_at is null or st.created_at <= p_end_at)
  )
  select jsonb_build_object(
    'total_tickets', count(*)::integer,
    'active_tickets', count(*) filter (
      where status in ('open', 'in_progress', 'waiting_for_user')
    )::integer,
    'escalated_tickets', count(*) filter (where is_escalated = true)::integer,
    'overdue_tickets', count(*) filter (
      where status in ('open', 'in_progress', 'waiting_for_user')
        and sla_due_at is not null
        and sla_due_at <= v_now
    )::integer,
    'reopened_tickets', count(*) filter (where reopened_count > 0)::integer
  )
  into v_unassigned
  from filtered;

  with filtered as (
    select
      st.status,
      st.is_escalated,
      st.sla_due_at,
      st.reopened_count
    from public.support_tickets st
    where st.assigned_to is not null
      and not exists (
        select 1
        from public.support_staff ss
        where ss.user_id = st.assigned_to
      )
      and (p_start_at is null or st.created_at >= p_start_at)
      and (p_end_at is null or st.created_at <= p_end_at)
  )
  select jsonb_build_object(
    'total_tickets', count(*)::integer,
    'active_tickets', count(*) filter (
      where status in ('open', 'in_progress', 'waiting_for_user')
    )::integer,
    'resolved_tickets', count(*) filter (where status = 'resolved')::integer,
    'closed_tickets', count(*) filter (where status = 'closed')::integer,
    'escalated_tickets', count(*) filter (where is_escalated = true)::integer,
    'overdue_tickets', count(*) filter (
      where status in ('open', 'in_progress', 'waiting_for_user')
        and sla_due_at is not null
        and sla_due_at <= v_now
    )::integer,
    'reopened_tickets', count(*) filter (where reopened_count > 0)::integer
  )
  into v_other_assigned
  from filtered;

  select coalesce(
    jsonb_agg(
      jsonb_build_object('key', row_status.status, 'count', row_status.cnt)
      order by row_status.cnt desc, row_status.status asc
    ),
    '[]'::jsonb
  )
  into v_by_status
  from (
    select st.status, count(*)::integer as cnt
    from public.support_tickets st
    where (p_start_at is null or st.created_at >= p_start_at)
      and (p_end_at is null or st.created_at <= p_end_at)
    group by st.status
  ) row_status;

  select coalesce(
    jsonb_agg(
      jsonb_build_object('key', row_priority.priority, 'count', row_priority.cnt)
      order by row_priority.cnt desc, row_priority.priority asc
    ),
    '[]'::jsonb
  )
  into v_by_priority
  from (
    select st.priority, count(*)::integer as cnt
    from public.support_tickets st
    where (p_start_at is null or st.created_at >= p_start_at)
      and (p_end_at is null or st.created_at <= p_end_at)
    group by st.priority
  ) row_priority;

  select coalesce(
    jsonb_agg(
      jsonb_build_object('key', row_cat.category_key, 'count', row_cat.cnt)
      order by row_cat.cnt desc, row_cat.category_key asc
    ),
    '[]'::jsonb
  )
  into v_by_category
  from (
    select lower(btrim(coalesce(st.category, 'other'))) as category_key, count(*)::integer as cnt
    from public.support_tickets st
    where (p_start_at is null or st.created_at >= p_start_at)
      and (p_end_at is null or st.created_at <= p_end_at)
    group by lower(btrim(coalesce(st.category, 'other')))
  ) row_cat;

  return jsonb_build_object(
    'summary', v_summary,
    'agents', v_agents,
    'unassigned', v_unassigned,
    'other_assigned', v_other_assigned,
    'by_status', v_by_status,
    'by_priority', v_by_priority,
    'by_category', v_by_category
  );
end;
$function$;

-- ============================================================================
-- 4. Strict Execution Privileges (service_role only)
-- ============================================================================

revoke all on function public.list_support_team_overview(uuid) from public, anon, authenticated;
revoke all on function public.find_support_staff_candidate_by_email(uuid, text) from public, anon, authenticated;
revoke all on function public.get_support_portal_reports(uuid, timestamptz, timestamptz) from public, anon, authenticated;

grant execute on function public.list_support_team_overview(uuid) to service_role;
grant execute on function public.find_support_staff_candidate_by_email(uuid, text) to service_role;
grant execute on function public.get_support_portal_reports(uuid, timestamptz, timestamptz) to service_role;

comment on function public.list_support_team_overview(uuid) is
  'Returns support_staff roster, active/resolved ticket counts, and staff audit logs for support.team.view.';
comment on function public.find_support_staff_candidate_by_email(uuid, text) is
  'Exact-match server-side auth.users email lookup for support.team.manage without exposing customer directories.';
comment on function public.get_support_portal_reports(uuid, timestamptz, timestamptz) is
  'Returns aggregate agent workload, SLA compliance, and resolution metrics for support.reports.view with zero customer PII.';
