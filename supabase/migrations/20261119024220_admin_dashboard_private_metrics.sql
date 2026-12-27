create or replace function public.get_admin_dashboard_private_metrics(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_role text;
  v_descriptive_submissions bigint;
begin
  if not public.has_admin_permission(p_user_id, 'dashboard.view') then
    raise exception 'Admin dashboard permission required';
  end if;

  select ar.role into v_role
  from public.admin_roles ar
  where ar.user_id = p_user_id and ar.is_active = true
  limit 1;

  select count(*) into v_descriptive_submissions
  from public.descriptive_submissions;

  return jsonb_build_object(
    'role', coalesce(v_role, 'staff'),
    'descriptiveSubmissions', v_descriptive_submissions
  );
end;
$function$;

revoke all on function public.get_admin_dashboard_private_metrics(uuid) from public, anon, authenticated;
grant execute on function public.get_admin_dashboard_private_metrics(uuid) to service_role;

comment on function public.get_admin_dashboard_private_metrics(uuid) is
  'Returns dashboard-only metrics for a verified admin user, including records in tables intentionally inaccessible to the service role directly.';
