create or replace function public.list_admin_roles(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_roles jsonb;
begin
  if not public.has_admin_permission(p_actor_id, 'admins.manage') then
    raise exception 'Admin management permission required';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ar.id, 'user_id', ar.user_id, 'role', ar.role,
        'is_active', ar.is_active, 'created_at', ar.created_at,
        'updated_at', ar.updated_at
      ) order by ar.created_at desc
    ),
    '[]'::jsonb
  )
  into v_roles
  from public.admin_roles ar;

  return v_roles;
end;
$function$;

create or replace function public.set_admin_role(
  p_actor_id uuid,
  p_target_user_id uuid,
  p_role text,
  p_is_active boolean default true
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_previous_role text;
  v_previous_active boolean;
  v_active_super_admins bigint;
begin
  if not public.has_admin_permission(p_actor_id, 'admins.manage') then
    raise exception 'Admin management permission required';
  end if;

  if p_target_user_id is null
     or p_role is null
     or p_role not in ('super_admin', 'admin', 'moderator')
     or p_is_active is null then
    raise exception 'Invalid admin role assignment';
  end if;

  if not exists (select 1 from auth.users where id = p_target_user_id) then
    raise exception 'Target user does not exist';
  end if;

  perform pg_advisory_xact_lock(hashtext('admin-role-management'));

  select ar.role, ar.is_active
    into v_previous_role, v_previous_active
    from public.admin_roles ar
   where ar.user_id = p_target_user_id
   for update;

  if v_previous_role = 'super_admin'
     and v_previous_active = true
     and (p_role <> 'super_admin' or p_is_active = false) then
    select count(*) into v_active_super_admins
      from public.admin_roles
     where role = 'super_admin' and is_active = true;
    if v_active_super_admins <= 1 then
      raise exception 'At least one active super admin must remain';
    end if;
  end if;

  insert into public.admin_roles (user_id, role, is_active, updated_at)
  values (p_target_user_id, p_role, p_is_active, now())
  on conflict (user_id) do update
    set role = excluded.role,
        is_active = excluded.is_active,
        updated_at = now();

  insert into public.admin_audit_logs (
    admin_user_id, action, target_type, target_id, metadata
  ) values (
    p_actor_id,
    case when v_previous_role is null then 'admin_role.created' else 'admin_role.updated' end,
    'admin_role',
    null,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'previous_role', v_previous_role,
      'previous_is_active', v_previous_active,
      'role', p_role,
      'is_active', p_is_active
    )
  );

  return true;
end;
$function$;

revoke all on function public.list_admin_roles(uuid) from public, anon, authenticated;
revoke all on function public.set_admin_role(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.list_admin_roles(uuid) to service_role;
grant execute on function public.set_admin_role(uuid, uuid, text, boolean) to service_role;

comment on function public.list_admin_roles(uuid) is
  'Returns admin role assignments only to users with admins.manage permission.';
comment on function public.set_admin_role(uuid, uuid, text, boolean) is
  'Creates or updates an admin role with audit logging and last-super-admin protection.';
