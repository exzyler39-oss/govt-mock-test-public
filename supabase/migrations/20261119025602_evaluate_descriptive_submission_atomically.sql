create or replace function public.evaluate_descriptive_submission(
  p_actor_id uuid,
  p_submission_id uuid,
  p_awarded_marks numeric,
  p_evaluator_notes text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_submission public.descriptive_submissions%rowtype;
  v_max_marks numeric;
begin
  if not public.has_admin_permission(p_actor_id, 'answers.review') then
    raise exception 'Answer review permission required';
  end if;
  if p_submission_id is null or p_awarded_marks is null or p_awarded_marks < 0
     or length(coalesce(p_evaluator_notes, '')) > 10000 then
    raise exception 'Invalid evaluation details';
  end if;
  select * into v_submission from public.descriptive_submissions where id = p_submission_id for update;
  if not found then raise exception 'Submission not found'; end if;
  if v_submission.status = 'draft' then raise exception 'Only submitted answers can be evaluated'; end if;
  select total_marks into v_max_marks from public.exam_blueprints where id = v_submission.blueprint_id;
  if v_max_marks is null then raise exception 'Paper maximum marks are not configured'; end if;
  if p_awarded_marks > v_max_marks then raise exception 'Awarded marks exceed paper maximum'; end if;
  update public.descriptive_submissions
  set awarded_marks = p_awarded_marks,
      evaluator_notes = nullif(btrim(coalesce(p_evaluator_notes, '')), ''),
      status = 'evaluated', evaluated_at = now(), updated_at = now()
  where id = p_submission_id;
  insert into public.admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
  values (p_actor_id, 'descriptive_submission.evaluated', 'descriptive_submission', null,
    jsonb_build_object('submission_id', p_submission_id, 'awarded_marks', p_awarded_marks, 'previous_status', v_submission.status));
  return jsonb_build_object('id', p_submission_id, 'status', 'evaluated',
    'awarded_marks', p_awarded_marks,
    'evaluator_notes', nullif(btrim(coalesce(p_evaluator_notes, '')), ''),
    'evaluated_at', now());
end;
$function$;

revoke all on function public.evaluate_descriptive_submission(uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.evaluate_descriptive_submission(uuid, uuid, numeric, text) to service_role;
