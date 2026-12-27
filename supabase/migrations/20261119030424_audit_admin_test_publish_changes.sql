create or replace function public.set_admin_test_publish_status(
  p_actor_id uuid,
  p_test_id bigint,
  p_is_published boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_previous boolean;
begin
  if not public.has_admin_permission(p_actor_id, 'tests.manage') then
    raise exception 'Test management permission required';
  end if;
  if p_test_id is null or p_is_published is null then
    raise exception 'A valid test and publish status are required';
  end if;
  select is_published into v_previous
    from public.tests where id = p_test_id for update;
  if not found then raise exception 'Test not found'; end if;

  if v_previous is distinct from p_is_published then
    update public.tests set is_published = p_is_published where id = p_test_id;
    insert into public.admin_audit_logs (
      admin_user_id, action, target_type, target_id, metadata
    ) values (
      p_actor_id,
      case when p_is_published then 'test.published' else 'test.unpublished' end,
      'test', null,
      jsonb_build_object('test_id', p_test_id, 'previous_is_published', v_previous, 'is_published', p_is_published)
    );
  end if;
  return jsonb_build_object('id', p_test_id, 'is_published', p_is_published);
end;
$function$;

revoke all on function public.set_admin_test_publish_status(uuid, bigint, boolean) from public, anon, authenticated;
grant execute on function public.set_admin_test_publish_status(uuid, bigint, boolean) to service_role;
comment on function public.set_admin_test_publish_status(uuid, bigint, boolean) is
  'Permission-checked, atomic test publishing update with an audit event.';
