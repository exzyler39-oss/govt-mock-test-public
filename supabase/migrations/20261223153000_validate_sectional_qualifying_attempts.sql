-- Make test_attempts metrics trigger aware of qualifying sections, descriptive/skill tests,
-- and per-section marking rules (required for SSC CGL Tier 2 Paper I & Admin custom tests).
CREATE OR REPLACE FUNCTION public.validate_test_attempt_metrics()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_total_questions integer;
  v_marks_per_question numeric;
  v_negative_marks numeric;
  v_unanswered_marks numeric;
  v_sections jsonb;
  v_is_skill_test boolean := false;
  v_is_descriptive_test boolean := false;
  v_scored_questions integer;
  v_has_custom_section_marks boolean := false;
  v_has_qualifying_or_descriptive boolean := false;
  v_expected_score numeric;
  v_expected_accuracy numeric;
  v_min_score numeric := 0;
  v_max_score numeric := 0;
  v_sec jsonb;
  v_sec_q integer;
  v_sec_pos numeric;
  v_sec_neg numeric;
  v_sec_unans numeric;
  v_sec_qual boolean;
  v_sec_resp text;
begin
  select total_questions, marks_per_question, negative_marks, coalesce(unanswered_marks, 0), coalesce(sections, '[]'::jsonb)
    into v_total_questions, v_marks_per_question, v_negative_marks, v_unanswered_marks, v_sections
  from public.tests
  where id = new.test_id;

  if jsonb_typeof(new.config_snapshot) = 'object' then
    v_is_skill_test := coalesce((new.config_snapshot ->> 'isSkillTest')::boolean, false);
    v_is_descriptive_test := coalesce((new.config_snapshot ->> 'isDescriptiveTest')::boolean, false);
    if jsonb_typeof(new.config_snapshot -> 'sections') = 'array'
       and jsonb_array_length(new.config_snapshot -> 'sections') > 0 then
      v_sections := new.config_snapshot -> 'sections';
    end if;
  end if;

  if new.status = 'completed' then
    if v_is_skill_test or v_is_descriptive_test then
      return new;
    end if;

    if jsonb_typeof(v_sections) = 'array' and jsonb_array_length(v_sections) > 0 then
      v_scored_questions := 0;
      for v_sec in select * from jsonb_array_elements(v_sections)
      loop
        v_sec_q := coalesce((v_sec ->> 'questionCount')::integer, (v_sec ->> 'question_count')::integer, 0);
        v_sec_qual := coalesce((v_sec ->> 'qualifyingOnly')::boolean, (v_sec ->> 'qualifying_only')::boolean, false);
        v_sec_resp := lower(coalesce(v_sec ->> 'responseType', v_sec ->> 'response_type', 'objective'));
        v_sec_pos := coalesce((v_sec ->> 'marksPerQuestion')::numeric, (v_sec ->> 'marks_per_question')::numeric, v_marks_per_question);
        v_sec_neg := coalesce((v_sec ->> 'negativeMarks')::numeric, (v_sec ->> 'negative_marks')::numeric, v_negative_marks);
        v_sec_unans := coalesce((v_sec ->> 'unansweredMarks')::numeric, (v_sec ->> 'unanswered_marks')::numeric, v_unanswered_marks, 0);

        if v_sec_qual or v_sec_resp = 'descriptive' then
          v_has_qualifying_or_descriptive := true;
        else
          v_scored_questions := v_scored_questions + v_sec_q;
          v_max_score := v_max_score + (v_sec_q * greatest(v_sec_pos, 0));
          v_min_score := v_min_score - (v_sec_q * greatest(v_sec_neg, abs(v_sec_unans), 0));
          if v_sec_pos <> v_marks_per_question or v_sec_neg <> v_negative_marks or v_sec_unans <> 0 then
            v_has_custom_section_marks := true;
          end if;
        end if;
      end loop;

      if not v_has_qualifying_or_descriptive or v_scored_questions = 0 then
        v_scored_questions := v_total_questions;
      end if;
    else
      v_scored_questions := v_total_questions;
    end if;

    if new.correct_count + new.wrong_count + new.unanswered_count <> v_scored_questions then
      raise exception 'Completed attempt counts must equal test total_questions';
    end if;

    if v_has_custom_section_marks then
      if new.score < v_min_score or new.score > v_max_score then
        raise exception 'Completed attempt score does not match test marking rules';
      end if;
    else
      v_expected_score := new.correct_count * v_marks_per_question - new.wrong_count * v_negative_marks;
      if new.score <> v_expected_score then
        raise exception 'Completed attempt score does not match test marking rules';
      end if;
    end if;

    v_expected_accuracy := case
      when new.correct_count + new.wrong_count > 0
        then round((new.correct_count::numeric / (new.correct_count + new.wrong_count)) * 100, 2)
      else 0
    end;
    if new.accuracy <> v_expected_accuracy then
      raise exception 'Completed attempt accuracy does not match answer counts';
    end if;
  else
    if new.correct_count <> 0 or new.wrong_count <> 0 or new.unanswered_count <> 0 or new.score <> 0 or new.accuracy <> 0 then
      raise exception 'In-progress attempt metrics must remain zero';
    end if;
  end if;
  return new;
end;
$function$;
