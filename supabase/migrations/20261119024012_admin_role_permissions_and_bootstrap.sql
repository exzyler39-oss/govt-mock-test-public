-- Expand the admin role model without granting moderators privileged access.
-- Existing admin APIs remain restricted until they opt into explicit permissions.

alter table public.admin_roles
  drop constraint if exists admin_roles_role_check;

alter table public.admin_roles
  add constraint admin_roles_role_check
  check (role in ('super_admin', 'admin', 'moderator'));

create or replace function public.is_active_admin(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select exists (
    select 1
    from public.admin_roles ar
    where ar.user_id = p_user_id
      and ar.role in ('super_admin', 'admin')
      and ar.is_active = true
  );
$function$;

create or replace function public.is_active_staff(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select exists (
    select 1
    from public.admin_roles ar
    where ar.user_id = p_user_id
      and ar.role in ('super_admin', 'admin', 'moderator')
      and ar.is_active = true
  );
$function$;

create or replace function public.has_admin_permission(
  p_user_id uuid,
  p_permission text
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select exists (
    select 1
    from public.admin_roles ar
    where ar.user_id = p_user_id
      and ar.is_active = true
      and case ar.role
        when 'super_admin' then p_permission in (
          'dashboard.view',
          'students.view', 'students.manage',
          'exam.manage', 'tests.manage', 'questions.manage',
          'results.view', 'answers.review',
          'payments.view', 'payments.manage', 'verification.manage',
          'support.manage',
          'admins.manage', 'audit.view', 'settings.manage'
        )
        when 'admin' then p_permission in (
          'dashboard.view',
          'students.view', 'students.manage',
          'exam.manage', 'tests.manage', 'questions.manage',
          'results.view', 'answers.review',
          'payments.view', 'payments.manage', 'verification.manage',
          'support.manage', 'audit.view'
        )
        when 'moderator' then p_permission in (
          'dashboard.view',
          'students.view',
          'results.view', 'answers.review',
          'support.manage'
        )
        else false
      end
  );
$function$;

-- Bootstrap is deliberately service-role-only. It can succeed only while
-- the admin table is empty, preventing public self-promotion.
create or replace function public.bootstrap_first_super_admin(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  if p_user_id is null then
    raise exception 'A valid user id is required';
  end if;

  if exists (select 1 from public.admin_roles) then
    raise exception 'Initial super admin has already been configured';
  end if;

  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'The selected auth user does not exist';
  end if;

  insert into public.admin_roles (user_id, role, is_active)
  values (p_user_id, 'super_admin', true);

  insert into public.admin_audit_logs (
    admin_user_id, action, target_type, target_id, metadata
  ) values (
    p_user_id, 'bootstrap.super_admin', 'admin_role', null,
    jsonb_build_object('method', 'one_time_service_role_bootstrap')
  );

  return true;
end;
$function$;

revoke all on function public.is_active_admin(uuid) from public, anon, authenticated;
revoke all on function public.is_active_staff(uuid) from public, anon, authenticated;
revoke all on function public.has_admin_permission(uuid, text) from public, anon, authenticated;
revoke all on function public.bootstrap_first_super_admin(uuid) from public, anon, authenticated;

grant execute on function public.is_active_admin(uuid) to service_role;
grant execute on function public.is_active_staff(uuid) to service_role;
grant execute on function public.has_admin_permission(uuid, text) to service_role;
grant execute on function public.bootstrap_first_super_admin(uuid) to service_role;

comment on function public.bootstrap_first_super_admin(uuid) is
  'One-time first super-admin bootstrap; executable only by service_role and only while admin_roles is empty.';
