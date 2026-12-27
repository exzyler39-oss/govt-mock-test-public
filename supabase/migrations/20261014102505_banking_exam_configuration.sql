ALTER TABLE public.tests
  ADD COLUMN IF NOT EXISTS stage_name text,
  ADD COLUMN IF NOT EXISTS paper text,
  ADD COLUMN IF NOT EXISTS session text,
  ADD COLUMN IF NOT EXISTS total_marks numeric,
  ADD COLUMN IF NOT EXISTS unanswered_marks numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_count integer,
  ADD COLUMN IF NOT EXISTS section_names text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS timing_mode text NOT NULL DEFAULT 'overall',
  ADD COLUMN IF NOT EXISTS section_order_sequential boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS allow_section_navigation boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS configuration_verified boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.tests.sections IS
  'Ordered JSON array of per-section configuration: slug, name, question_count, duration_seconds, marks_per_question, negative_marks, unanswered_marks, total_marks.';
COMMENT ON COLUMN public.tests.configuration_verified IS
  'Must be set only after the stage-specific official pattern and all test timing/scoring values have been verified.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tests_sections_array_check'
      AND conrelid = 'public.tests'::regclass
  ) THEN
    ALTER TABLE public.tests
      ADD CONSTRAINT tests_sections_array_check
      CHECK (jsonb_typeof(sections) = 'array');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tests_timing_mode_check'
      AND conrelid = 'public.tests'::regclass
  ) THEN
    ALTER TABLE public.tests
      ADD CONSTRAINT tests_timing_mode_check
      CHECK (timing_mode IN ('overall', 'sectional'));
  END IF;
END;
$$;

ALTER TABLE public.test_attempts
  ADD COLUMN IF NOT EXISTS submission_key uuid,
  ADD COLUMN IF NOT EXISTS config_snapshot jsonb;

COMMENT ON COLUMN public.test_attempts.submission_key IS
  'Client-generated idempotency UUID; unique per user to prevent duplicate submissions.';
COMMENT ON COLUMN public.test_attempts.config_snapshot IS
  'Immutable scoring, stage, section, and timing configuration captured when this attempt is submitted.';

CREATE UNIQUE INDEX IF NOT EXISTS test_attempts_user_submission_key_unique
  ON public.test_attempts (user_id, submission_key);

INSERT INTO public.exams (name, slug, description)
VALUES
  ('IBPS PO', 'ibps-po', 'IBPS Probationary Officer mock tests by stage.'),
  ('IBPS Clerk / CSA', 'ibps-clerk', 'IBPS Clerk / Customer Service Associate mock tests by stage.'),
  ('IBPS RRB Officer Scale-I', 'ibps-rrb-po', 'IBPS RRB Officer Scale-I mock tests by stage.'),
  ('IBPS RRB Office Assistant', 'ibps-rrb-clerk', 'IBPS RRB Office Assistant mock tests by stage.'),
  ('SBI PO', 'sbi-po', 'SBI Probationary Officer mock tests by stage.'),
  ('SBI Clerk', 'sbi-clerk', 'SBI Clerk mock tests by stage.')
ON CONFLICT (slug) DO NOTHING;

CREATE OR REPLACE FUNCTION public.validate_published_test_configuration()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  exam_slug text;
  question_total integer;
  section_entry jsonb;
  configured_question_total integer := 0;
  question_section_total integer;
  calculated_total_marks numeric := 0;
BEGIN
  IF NOT NEW.is_published THEN
    RETURN NEW;
  END IF;

  SELECT exams.slug INTO exam_slug
  FROM public.exams
  WHERE exams.id = NEW.exam_id;

  IF exam_slug IS NULL THEN
    RAISE EXCEPTION 'Published tests must reference an existing exam';
  END IF;

  IF exam_slug NOT IN ('ibps-po', 'ibps-clerk', 'ibps-rrb-po',
                       'ibps-rrb-clerk', 'sbi-po', 'sbi-clerk') THEN
    RETURN NEW;
  END IF;

  IF NEW.slug NOT LIKE exam_slug || '-%' THEN
    RAISE EXCEPTION 'Published Banking test slug must match its exam';
  END IF;

  IF NEW.total_questions IS NULL OR NEW.total_questions <= 0
     OR NEW.duration_minutes IS NULL OR NEW.duration_minutes <= 0
     OR NEW.marks_per_question IS NULL OR NEW.marks_per_question <= 0
     OR NEW.negative_marks IS NULL OR NEW.negative_marks < 0
     OR (NEW.total_marks IS NOT NULL AND NEW.total_marks <= 0) THEN
    RAISE EXCEPTION 'Published tests require valid question, duration, and scoring configuration';
  END IF;

  IF NOT NEW.configuration_verified OR NEW.stage_name IS NULL
     OR btrim(NEW.stage_name) = ''
     OR (coalesce(NEW.section_count, 0) = 0
         AND cardinality(NEW.section_names) = 0
         AND jsonb_array_length(NEW.sections) = 0) THEN
    RAISE EXCEPTION 'Banking tests require verified stage and section configuration';
  END IF;

  SELECT count(*) INTO question_total
  FROM public.questions
  WHERE questions.test_id = NEW.id;

  IF question_total <> NEW.total_questions THEN
    RAISE EXCEPTION 'Published test question count (%) does not match configured total (%)',
      question_total, NEW.total_questions;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.questions
    WHERE questions.test_id = NEW.id
      AND (questions.question_number IS NULL OR questions.question_number <= 0)
  ) OR EXISTS (
    SELECT questions.question_number
    FROM public.questions
    WHERE questions.test_id = NEW.id
    GROUP BY questions.question_number
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Published test questions require unique positive question numbers';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.questions
    WHERE questions.test_id = NEW.id
      AND (
        nullif(btrim(questions.question_text), '') IS NULL
        OR nullif(btrim(questions.section), '') IS NULL
        OR coalesce(btrim(questions.option_a), '') = ''
        OR coalesce(btrim(questions.option_b), '') = ''
        OR coalesce(upper(btrim(questions.correct_option)), '') NOT IN
          ('A', 'B', 'C', 'D', 'OPTION_A', 'OPTION_B', 'OPTION_C', 'OPTION_D',
           '1', '2', '3', '4')
        OR CASE upper(btrim(questions.correct_option))
          WHEN 'A' THEN coalesce(btrim(questions.option_a), '') = ''
          WHEN 'OPTION_A' THEN coalesce(btrim(questions.option_a), '') = ''
          WHEN '1' THEN coalesce(btrim(questions.option_a), '') = ''
          WHEN 'B' THEN coalesce(btrim(questions.option_b), '') = ''
          WHEN 'OPTION_B' THEN coalesce(btrim(questions.option_b), '') = ''
          WHEN '2' THEN coalesce(btrim(questions.option_b), '') = ''
          WHEN 'C' THEN coalesce(btrim(questions.option_c), '') = ''
          WHEN 'OPTION_C' THEN coalesce(btrim(questions.option_c), '') = ''
          WHEN '3' THEN coalesce(btrim(questions.option_c), '') = ''
          WHEN 'D' THEN coalesce(btrim(questions.option_d), '') = ''
          WHEN 'OPTION_D' THEN coalesce(btrim(questions.option_d), '') = ''
          WHEN '4' THEN coalesce(btrim(questions.option_d), '') = ''
          ELSE true
        END
      )
  ) THEN
    RAISE EXCEPTION 'Published test questions require text, section, options, and a valid answer key';
  END IF;

  IF NEW.section_count IS NOT NULL AND NEW.section_count <>
    (SELECT count(DISTINCT questions.section)
     FROM public.questions
     WHERE questions.test_id = NEW.id) THEN
    RAISE EXCEPTION 'Configured section count does not match question data';
  END IF;

  IF cardinality(NEW.section_names) > 0 AND (
    cardinality(NEW.section_names) <> (
      SELECT count(DISTINCT questions.section)
      FROM public.questions
      WHERE questions.test_id = NEW.id
    )
    OR EXISTS (
      SELECT 1
      FROM unnest(NEW.section_names) AS names(section_name)
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.questions
        WHERE questions.test_id = NEW.id
          AND questions.section = names.section_name
      )
    )
  ) THEN
    RAISE EXCEPTION 'Configured section names do not match question data';
  END IF;

  IF jsonb_array_length(NEW.sections) > 0 THEN
    FOR section_entry IN SELECT value FROM jsonb_array_elements(NEW.sections)
    LOOP
      IF nullif(btrim(section_entry->>'name'), '') IS NULL
         OR coalesce((section_entry->>'question_count')::integer, 0) <= 0
         OR coalesce((section_entry->>'marks_per_question')::numeric, NEW.marks_per_question) <= 0
         OR coalesce((section_entry->>'negative_marks')::numeric, NEW.negative_marks) < 0
         OR (section_entry ? 'total_marks'
             AND (section_entry->>'total_marks')::numeric <= 0) THEN
        RAISE EXCEPTION 'Published test sections require valid names, question counts, and scoring';
      END IF;

      configured_question_total :=
        configured_question_total + (section_entry->>'question_count')::integer;
      calculated_total_marks := calculated_total_marks + coalesce(
        (section_entry->>'total_marks')::numeric,
        (section_entry->>'question_count')::integer *
          coalesce((section_entry->>'marks_per_question')::numeric, NEW.marks_per_question)
      );

      SELECT count(*) INTO question_section_total
      FROM public.questions
      WHERE questions.test_id = NEW.id
        AND questions.section = section_entry->>'name';

      IF question_section_total <> (section_entry->>'question_count')::integer THEN
        RAISE EXCEPTION 'Section "%" question count does not match its configuration',
          section_entry->>'name';
      END IF;

      IF NEW.timing_mode = 'sectional'
         AND coalesce((section_entry->>'duration_seconds')::integer, 0) <= 0 THEN
        RAISE EXCEPTION 'Sectional timing requires a positive duration for every section';
      END IF;
    END LOOP;

    IF configured_question_total <> NEW.total_questions THEN
      RAISE EXCEPTION 'Configured section question counts do not match the test total';
    END IF;

    IF NEW.total_marks IS NOT NULL
       AND abs(calculated_total_marks - NEW.total_marks) > 0.0001 THEN
      RAISE EXCEPTION 'Configured total marks do not match section scoring';
    END IF;

    IF (
      SELECT count(DISTINCT questions.section)
      FROM public.questions
      WHERE questions.test_id = NEW.id
    ) <> jsonb_array_length(NEW.sections) THEN
      RAISE EXCEPTION 'Configured section list does not match question sections';
    END IF;
  ELSIF NEW.timing_mode = 'sectional' THEN
    RAISE EXCEPTION 'Sectional timing requires section configuration';
  ELSIF NEW.total_marks IS NOT NULL
        AND abs(NEW.total_questions * NEW.marks_per_question - NEW.total_marks) > 0.0001 THEN
    RAISE EXCEPTION 'Configured total marks do not match test scoring';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_published_test_configuration
  ON public.tests;
CREATE TRIGGER validate_published_test_configuration
BEFORE INSERT OR UPDATE OF is_published, exam_id, total_questions,
  duration_minutes, marks_per_question, negative_marks, sections,
  timing_mode, stage_name, paper, session, total_marks,
  unanswered_marks, section_count, section_names,
  section_order_sequential, allow_section_navigation,
  configuration_verified
ON public.tests
FOR EACH ROW
EXECUTE FUNCTION public.validate_published_test_configuration();

CREATE OR REPLACE FUNCTION public.prevent_published_banking_question_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  affected_test_id bigint;
  exam_slug text;
  published boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    affected_test_id := OLD.test_id;

    SELECT exams.slug, tests.is_published
    INTO exam_slug, published
    FROM public.tests
    JOIN public.exams ON exams.id = tests.exam_id
    WHERE tests.id = affected_test_id;

    IF exam_slug IN ('ibps-po', 'ibps-clerk', 'ibps-rrb-po',
                     'ibps-rrb-clerk', 'sbi-po', 'sbi-clerk')
       AND (published OR EXISTS (
         SELECT 1 FROM public.test_attempts
         WHERE test_attempts.test_id = affected_test_id
       )) THEN
      RAISE EXCEPTION 'Banking questions cannot be changed while published or after an attempt exists';
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' THEN
    affected_test_id := NEW.test_id;

    SELECT exams.slug, tests.is_published
    INTO exam_slug, published
    FROM public.tests
    JOIN public.exams ON exams.id = tests.exam_id
    WHERE tests.id = affected_test_id;

    IF exam_slug IN ('ibps-po', 'ibps-clerk', 'ibps-rrb-po',
                     'ibps-rrb-clerk', 'sbi-po', 'sbi-clerk')
       AND (published OR EXISTS (
         SELECT 1 FROM public.test_attempts
         WHERE test_attempts.test_id = affected_test_id
       )) THEN
      RAISE EXCEPTION 'Banking questions cannot be changed while published or after an attempt exists';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_published_banking_question_changes
  ON public.questions;
CREATE TRIGGER prevent_published_banking_question_changes
BEFORE INSERT OR UPDATE OR DELETE
ON public.questions
FOR EACH ROW
EXECUTE FUNCTION public.prevent_published_banking_question_changes();
