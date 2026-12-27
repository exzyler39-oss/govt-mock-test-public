create or replace function public.list_admin_audit_logs(
  p_actor_id uuid,
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_logs jsonb;
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 200));
begin
  if not public.has_admin_permission(p_actor_id, 'audit.view') then
    raise exception 'Audit log permission required';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', l.id, 'admin_user_id', l.admin_user_id, 'action', l.action,
        'target_type', l.target_type, 'target_id', l.target_id,
        'metadata', l.metadata, 'created_at', l.created_at
      ) order by l.created_at desc
    ),
    '[]'::jsonb
  )
  into v_logs
  from (
    select id, admin_user_id, action, target_type, target_id, metadata, created_at
    from public.admin_audit_logs
    order by created_at desc
    limit v_limit
  ) l;

  return v_logs;
end;
$function$;

revoke all on function public.list_admin_audit_logs(uuid, integer) from public, anon, authenticated;
grant execute on function public.list_admin_audit_logs(uuid, integer) to service_role;

comment on function public.list_admin_audit_logs(uuid, integer) is
  'Returns a bounded audit log page only to users with audit.view permission.';
