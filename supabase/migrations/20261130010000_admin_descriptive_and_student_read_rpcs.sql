-- Read-only SECURITY DEFINER RPCs for authorized admin inspection of tables
-- whose direct REST grants are intentionally revoked from service_role
-- (descriptive_submissions, descriptive_answers, exam_blueprints, saved_questions).
-- Responses are strictly bounded and surface explicit truncation indicators.
-- Do NOT execute automatically on production without explicit approval.

create or replace function public.get_admin_descriptive_submissions(
  p_actor_id uuid,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_max_answers integer := 25;
  v_max_answer_chars integer := 4000;
  v_count integer := 0;
  v_submissions jsonb;
begin
  if p_actor_id is null or not public.has_admin_permission(p_actor_id, 'answers.review') then
    raise exception 'Answer review permission required';
  end if;

  with bounded as (
    select
      s.id,
      s.user_id,
      s.test_id,
      s.attempt_id,
      s.exam_id,
      s.blueprint_id,
      s.optional_subject,
      s.status,
      s.submitted_at,
      s.evaluated_at,
      s.awarded_marks,
      s.evaluator_notes,
      s.created_at,
      s.updated_at
    from public.descriptive_submissions s
    order by s.submitted_at desc nulls last, s.created_at desc
    limit v_limit + 1
  ),
  limited_rows as (
    select * from bounded limit v_limit
  )
  select
    (select count(*) from bounded),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'user_id', r.user_id,
          'test_id', r.test_id,
          'attempt_id', r.attempt_id,
          'exam_id', r.exam_id,
          'blueprint_id', r.blueprint_id,
          'optional_subject', r.optional_subject,
          'status', r.status,
          'submitted_at', r.submitted_at,
          'evaluated_at', r.evaluated_at,
          'awarded_marks', r.awarded_marks,
          'evaluator_notes', r.evaluator_notes,
          'created_at', r.created_at,
          'updated_at', r.updated_at,
          'student_name', coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.username), ''), 'Student'),
          'max_marks', b.total_marks,
          'blueprint', case
            when b.id is null then null
            else jsonb_build_object(
              'id', b.id,
              'total_marks', b.total_marks,
              'stage_name', b.stage_name,
              'paper_name', b.paper_name,
              'session_name', b.session_name
            )
          end,
          'total_answer_count', coalesce(ans_stats.total_count, 0),
          'answers_truncated', coalesce(ans_stats.total_count, 0) > v_max_answers,
          'answers', coalesce(ans_stats.items, '[]'::jsonb)
        )
        order by r.submitted_at desc nulls last, r.created_at desc
      ),
      '[]'::jsonb
    )
  into v_count, v_submissions
  from limited_rows r
  left join public.profiles p on p.id = r.user_id
  left join public.exam_blueprints b on b.id = r.blueprint_id
  left join lateral (
    with total_ans as (
      select count(*)::integer as total_count
      from public.descriptive_answers a_cnt
      where a_cnt.submission_id = r.id
    ),
    bounded_ans as (
      select
        a.id,
        a.submission_id,
        a.question_key,
        left(coalesce(a.answer_text, ''), v_max_answer_chars) as preview_text,
        char_length(coalesce(a.answer_text, '')) as total_chars,
        a.word_count,
        a.awarded_marks,
        a.evaluator_notes,
        a.submitted_at,
        a.evaluated_at,
        a.created_at
      from public.descriptive_answers a
      where a.submission_id = r.id
      order by a.created_at asc
      limit v_max_answers
    )
    select
      (select total_count from total_ans) as total_count,
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', ba.id,
              'submission_id', ba.submission_id,
              'question_key', ba.question_key,
              'answer_text', ba.preview_text,
              'answer_text_length', ba.total_chars,
              'answer_truncated', ba.total_chars > v_max_answer_chars,
              'word_count', ba.word_count,
              'awarded_marks', ba.awarded_marks,
              'evaluator_notes', ba.evaluator_notes,
              'submitted_at', ba.submitted_at,
              'evaluated_at', ba.evaluated_at
            )
            order by ba.created_at asc
          )
          from bounded_ans ba
        ),
        '[]'::jsonb
      ) as items
  ) ans_stats on true;

  return jsonb_build_object(
    'submissions', coalesce(v_submissions, '[]'::jsonb),
    'limited', (v_count > v_limit)
  );
end;
$function$;

create or replace function public.get_admin_student_descriptive_submissions(
  p_actor_id uuid,
  p_student_id uuid,
  p_attempt_id uuid default null,
  p_limit integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_max_answers integer := 50;
  v_max_answer_chars integer := 8000;
  v_count integer := 0;
  v_submissions jsonb;
begin
  if p_student_id is null then
    raise exception 'Student identifier is required';
  end if;

  if p_actor_id is null
     or not public.has_admin_permission(p_actor_id, 'students.view')
     or not public.has_admin_permission(p_actor_id, 'answers.review') then
    raise exception 'Student answer review permission required';
  end if;

  with bounded as (
    select
      sub.id,
      sub.attempt_id,
      sub.test_id,
      sub.exam_id,
      sub.blueprint_id,
      sub.status,
      sub.submitted_at,
      sub.evaluated_at,
      sub.awarded_marks,
      sub.evaluator_notes,
      sub.optional_subject,
      sub.created_at
    from public.descriptive_submissions sub
    where sub.user_id = p_student_id
      and (p_attempt_id is null or sub.attempt_id = p_attempt_id)
    order by sub.submitted_at desc nulls last, sub.created_at desc
    limit v_limit + 1
  ),
  limited_rows as (
    select * from bounded limit v_limit
  )
  select
    (select count(*) from bounded),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'attemptId', s.attempt_id,
          'testId', s.test_id,
          'examId', s.exam_id,
          'blueprintId', s.blueprint_id,
          'status', s.status,
          'submittedAt', s.submitted_at,
          'evaluatedAt', s.evaluated_at,
          'awardedMarks', s.awarded_marks,
          'maxMarks', b.total_marks,
          'paperName', b.paper_name,
          'stageName', b.stage_name,
          'evaluatorNotes', s.evaluator_notes,
          'optionalSubject', s.optional_subject,
          'totalAnswerCount', coalesce(ans_stats.total_count, 0),
          'answersTruncated', coalesce(ans_stats.total_count, 0) > v_max_answers,
          'answers', coalesce(ans_stats.items, '[]'::jsonb)
        )
        order by s.submitted_at desc nulls last, s.created_at desc
      ),
      '[]'::jsonb
    )
  into v_count, v_submissions
  from limited_rows s
  left join public.exam_blueprints b on b.id = s.blueprint_id
  left join lateral (
    with total_ans as (
      select count(*)::integer as total_count
      from public.descriptive_answers a_cnt
      where a_cnt.submission_id = s.id
    ),
    bounded_ans as (
      select
        a.id,
        a.question_key,
        left(coalesce(a.answer_text, ''), v_max_answer_chars) as preview_text,
        char_length(coalesce(a.answer_text, '')) as total_chars,
        a.word_count,
        a.awarded_marks,
        a.evaluator_notes,
        a.submitted_at,
        a.evaluated_at,
        a.created_at
      from public.descriptive_answers a
      where a.submission_id = s.id
      order by a.created_at asc
      limit v_max_answers
    )
    select
      (select total_count from total_ans) as total_count,
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', ba.id,
              'questionKey', ba.question_key,
              'answerText', ba.preview_text,
              'answerTextLength', ba.total_chars,
              'answerTruncated', ba.total_chars > v_max_answer_chars,
              'wordCount', ba.word_count,
              'awardedMarks', ba.awarded_marks,
              'evaluatorNotes', ba.evaluator_notes,
              'submittedAt', ba.submitted_at,
              'evaluatedAt', ba.evaluated_at
            )
            order by ba.created_at asc
          )
          from bounded_ans ba
        ),
        '[]'::jsonb
      ) as items
  ) ans_stats on true;

  return jsonb_build_object(
    'submissions', coalesce(v_submissions, '[]'::jsonb),
    'limited', (v_count > v_limit)
  );
end;
$function$;

create or replace function public.get_admin_student_saved_questions_count(
  p_actor_id uuid,
  p_student_id uuid
)
returns bigint
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_count bigint;
begin
  if p_student_id is null then
    raise exception 'Student identifier is required';
  end if;

  if p_actor_id is null or not public.has_admin_permission(p_actor_id, 'students.view') then
    raise exception 'Student view permission required';
  end if;

  select count(*)::bigint
  into v_count
  from public.saved_questions
  where user_id = p_student_id;

  return coalesce(v_count, 0);
end;
$function$;

revoke all on function public.get_admin_descriptive_submissions(uuid, integer) from public, anon, authenticated;
revoke all on function public.get_admin_student_descriptive_submissions(uuid, uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.get_admin_student_saved_questions_count(uuid, uuid) from public, anon, authenticated;

grant execute on function public.get_admin_descriptive_submissions(uuid, integer) to service_role;
grant execute on function public.get_admin_student_descriptive_submissions(uuid, uuid, uuid, integer) to service_role;
grant execute on function public.get_admin_student_saved_questions_count(uuid, uuid) to service_role;

comment on function public.get_admin_descriptive_submissions(uuid, integer) is
  'Returns bounded descriptive submissions with scoped, size-capped answer previews and truncation metadata only to admins with answers.review.';
comment on function public.get_admin_student_descriptive_submissions(uuid, uuid, uuid, integer) is
  'Returns a single student descriptive submissions and scoped, size-capped answer previews only to admins with students.view and answers.review.';
comment on function public.get_admin_student_saved_questions_count(uuid, uuid) is
  'Returns saved question count for one student only to admins with students.view.';
