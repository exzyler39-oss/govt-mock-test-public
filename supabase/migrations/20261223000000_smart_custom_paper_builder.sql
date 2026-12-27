-- Smart Custom Paper Builder & Advanced Topic-Wise Question System
-- Additive, idempotent migration extending existing question bank and adding
-- immutable custom paper snapshots, student-scoped question rotation history,
-- and daily practice records with strict RLS.

CREATE OR REPLACE FUNCTION public.compute_question_content_hash(
  p_question_text text,
  p_option_a text,
  p_option_b text,
  p_option_c text,
  p_option_d text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $fn$
  SELECT encode(
    sha256(
      convert_to(
        concat_ws(
          E'\x1f',
          regexp_replace(lower(btrim(coalesce(p_question_text, ''))), '\s+', ' ', 'g'),
          regexp_replace(lower(btrim(coalesce(p_option_a, ''))), '\s+', ' ', 'g'),
          regexp_replace(lower(btrim(coalesce(p_option_b, ''))), '\s+', ' ', 'g'),
          regexp_replace(lower(btrim(coalesce(p_option_c, ''))), '\s+', ' ', 'g'),
          regexp_replace(lower(btrim(coalesce(p_option_d, ''))), '\s+', ' ', 'g')
        ),
        'UTF8'
      )
    ),
    'hex'
  );
$fn$;

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS difficulty text NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS content_hash text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.questions'::regclass
      AND conname = 'questions_difficulty_check'
  ) THEN
    ALTER TABLE public.questions
      ADD CONSTRAINT questions_difficulty_check
      CHECK (difficulty IN ('easy', 'medium', 'hard'));
  END IF;
END $$;

UPDATE public.questions
SET content_hash = public.compute_question_content_hash(
  question_text,
  option_a,
  option_b,
  option_c,
  option_d
)
WHERE content_hash IS NULL;

CREATE OR REPLACE FUNCTION public.sync_question_metadata_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $fn$
BEGIN
  IF NEW.difficulty IS NULL OR btrim(NEW.difficulty) = '' THEN
    NEW.difficulty := 'medium';
  ELSIF lower(btrim(NEW.difficulty)) = 'moderate' THEN
    NEW.difficulty := 'medium';
  ELSE
    NEW.difficulty := lower(btrim(NEW.difficulty));
  END IF;

  NEW.content_hash := public.compute_question_content_hash(
    NEW.question_text,
    NEW.option_a,
    NEW.option_b,
    NEW.option_c,
    NEW.option_d
  );
  NEW.updated_at := now();
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS questions_sync_metadata_trg ON public.questions;
CREATE TRIGGER questions_sync_metadata_trg
  BEFORE INSERT OR UPDATE ON public.questions
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_question_metadata_columns();

CREATE INDEX IF NOT EXISTS questions_test_published_difficulty_idx
  ON public.questions (test_id, is_published, difficulty);

CREATE INDEX IF NOT EXISTS questions_content_hash_idx
  ON public.questions (content_hash)
  WHERE content_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.custom_papers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  primary_exam_id bigint NOT NULL REFERENCES public.exams(id),
  title text NOT NULL,
  is_saved boolean NOT NULL DEFAULT false,
  builder_mode text NOT NULL CHECK (builder_mode IN ('automatic', 'manual', 'daily_practice')),
  practice_mode text NOT NULL CHECK (practice_mode IN ('fresh', 'mixed', 'revision', 'smart_adaptive')),
  difficulty_mode text NOT NULL CHECK (difficulty_mode IN ('easy', 'medium', 'hard', 'mixed')),
  source_exam_ids bigint[] NOT NULL,
  subject_ids bigint[] NOT NULL DEFAULT '{}'::bigint[],
  topic_ids bigint[] NOT NULL DEFAULT '{}'::bigint[],
  question_count integer NOT NULL CHECK (question_count > 0),
  max_allowed_questions integer NOT NULL CHECK (max_allowed_questions > 0),
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  duration_mode text NOT NULL CHECK (duration_mode IN ('recommended', 'custom')),
  marking_scheme jsonb NOT NULL DEFAULT '{}'::jsonb,
  settings_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS custom_papers_user_created_idx
  ON public.custom_papers (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS custom_papers_user_exam_idx
  ON public.custom_papers (user_id, primary_exam_id, created_at DESC);

ALTER TABLE public.custom_papers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS custom_papers_select_own ON public.custom_papers;
CREATE POLICY custom_papers_select_own
  ON public.custom_papers
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS custom_papers_update_own ON public.custom_papers;
CREATE POLICY custom_papers_update_own
  ON public.custom_papers
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS custom_papers_delete_own ON public.custom_papers;
CREATE POLICY custom_papers_delete_own
  ON public.custom_papers
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.custom_paper_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paper_id uuid NOT NULL REFERENCES public.custom_papers(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  source_question_id bigint NOT NULL REFERENCES public.questions(id),
  source_exam_id bigint NOT NULL REFERENCES public.exams(id),
  subject_id bigint,
  topic_id bigint,
  section_name text NOT NULL,
  question_text text NOT NULL,
  passage text,
  option_a text NOT NULL,
  option_b text NOT NULL,
  option_c text NOT NULL,
  option_d text NOT NULL,
  correct_option text NOT NULL,
  explanation text,
  difficulty text NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  marks_per_question numeric NOT NULL CHECK (marks_per_question > 0),
  negative_marks numeric NOT NULL DEFAULT 0 CHECK (negative_marks >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS custom_paper_questions_paper_position_uidx
  ON public.custom_paper_questions (paper_id, position);

CREATE UNIQUE INDEX IF NOT EXISTS custom_paper_questions_paper_source_uidx
  ON public.custom_paper_questions (paper_id, source_question_id);

CREATE INDEX IF NOT EXISTS custom_paper_questions_source_question_idx
  ON public.custom_paper_questions (source_question_id);

-- RLS enabled without public SELECT policies so answer keys and explanations
-- can only be served through validated server routes after submission/reveal.
ALTER TABLE public.custom_paper_questions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.custom_paper_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paper_id uuid NOT NULL REFERENCES public.custom_papers(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  submission_key uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'abandoned')),
  answer_visibility_mode text NOT NULL DEFAULT 'exam' CHECK (answer_visibility_mode IN ('exam', 'learning')),
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  config_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  section_timings jsonb NOT NULL DEFAULT '{}'::jsonb,
  question_timings jsonb NOT NULL DEFAULT '{}'::jsonb,
  timing_checkpoints uuid[] NOT NULL DEFAULT '{}'::uuid[],
  score numeric NOT NULL DEFAULT 0,
  correct_count integer NOT NULL DEFAULT 0,
  wrong_count integer NOT NULL DEFAULT 0,
  unanswered_count integer NOT NULL DEFAULT 0,
  accuracy numeric NOT NULL DEFAULT 0,
  time_taken_seconds integer NOT NULL DEFAULT 0,
  analytics_snapshot jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  abandoned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS custom_paper_attempts_one_in_progress_uidx
  ON public.custom_paper_attempts (user_id, paper_id)
  WHERE status = 'in_progress';

CREATE UNIQUE INDEX IF NOT EXISTS custom_paper_attempts_user_submission_key_uidx
  ON public.custom_paper_attempts (user_id, submission_key);

CREATE INDEX IF NOT EXISTS custom_paper_attempts_user_status_idx
  ON public.custom_paper_attempts (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS custom_paper_attempts_paper_idx
  ON public.custom_paper_attempts (paper_id, created_at DESC);

ALTER TABLE public.custom_paper_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS custom_paper_attempts_select_own ON public.custom_paper_attempts;
CREATE POLICY custom_paper_attempts_select_own
  ON public.custom_paper_attempts
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.student_question_history (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  question_id bigint NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  generated_count integer NOT NULL DEFAULT 0 CHECK (generated_count >= 0),
  last_generated_at timestamptz,
  view_count integer NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  first_viewed_at timestamptz,
  last_viewed_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  correct_count integer NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
  incorrect_count integer NOT NULL DEFAULT 0 CHECK (incorrect_count >= 0),
  last_attempted_at timestamptz,
  last_answer_status text CHECK (last_answer_status IS NULL OR last_answer_status IN ('correct', 'incorrect')),
  last_exam_id bigint REFERENCES public.exams(id) ON DELETE SET NULL,
  last_subject_id bigint REFERENCES public.exam_subjects(id) ON DELETE SET NULL,
  last_topic_id bigint REFERENCES public.exam_topics(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, question_id)
);

CREATE INDEX IF NOT EXISTS student_question_history_fresh_idx
  ON public.student_question_history (user_id, view_count, last_viewed_at);

CREATE INDEX IF NOT EXISTS student_question_history_revision_idx
  ON public.student_question_history (user_id, last_answer_status, last_attempted_at DESC);

CREATE INDEX IF NOT EXISTS student_question_history_topic_idx
  ON public.student_question_history (user_id, last_topic_id);

ALTER TABLE public.student_question_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS student_question_history_select_own ON public.student_question_history;
CREATE POLICY student_question_history_select_own
  ON public.student_question_history
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.student_daily_practice_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  exam_id bigint NOT NULL REFERENCES public.exams(id),
  practice_date date NOT NULL DEFAULT current_date,
  paper_id uuid NOT NULL REFERENCES public.custom_papers(id) ON DELETE CASCADE,
  weak_topic_ids bigint[] NOT NULL DEFAULT '{}'::bigint[],
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS student_daily_practice_user_exam_date_idx
  ON public.student_daily_practice_records (user_id, exam_id, practice_date DESC);

ALTER TABLE public.student_daily_practice_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS student_daily_practice_select_own ON public.student_daily_practice_records;
CREATE POLICY student_daily_practice_select_own
  ON public.student_daily_practice_records
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Service-role atomic trackers preserving strict separation between
-- Generated (does NOT mark Viewed), Viewed (only on display), and Attempted.

CREATE OR REPLACE FUNCTION public.record_student_question_generated(
  p_user_id uuid,
  p_question_ids bigint[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $fn$
BEGIN
  IF p_user_id IS NULL OR p_question_ids IS NULL OR coalesce(array_length(p_question_ids, 1), 0) = 0 THEN
    RETURN;
  END IF;

  INSERT INTO public.student_question_history (
    user_id,
    question_id,
    generated_count,
    last_generated_at
  )
  SELECT
    p_user_id,
    qid,
    1,
    now()
  FROM unnest(p_question_ids) AS qid
  GROUP BY qid
  ON CONFLICT (user_id, question_id)
  DO UPDATE SET
    generated_count = public.student_question_history.generated_count + 1,
    last_generated_at = now(),
    updated_at = now();
END;
$fn$;

CREATE OR REPLACE FUNCTION public.record_student_question_viewed(
  p_user_id uuid,
  p_question_id bigint,
  p_viewed_at timestamptz DEFAULT now(),
  p_exam_id bigint DEFAULT NULL,
  p_subject_id bigint DEFAULT NULL,
  p_topic_id bigint DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $fn$
DECLARE
  effective_viewed_at timestamptz := coalesce(p_viewed_at, now());
BEGIN
  IF p_user_id IS NULL OR p_question_id IS NULL OR p_question_id <= 0 THEN
    RETURN;
  END IF;

  INSERT INTO public.student_question_history (
    user_id,
    question_id,
    view_count,
    first_viewed_at,
    last_viewed_at,
    last_exam_id,
    last_subject_id,
    last_topic_id
  )
  VALUES (
    p_user_id,
    p_question_id,
    1,
    effective_viewed_at,
    effective_viewed_at,
    p_exam_id,
    p_subject_id,
    p_topic_id
  )
  ON CONFLICT (user_id, question_id)
  DO UPDATE SET
    view_count = public.student_question_history.view_count + 1,
    first_viewed_at = coalesce(public.student_question_history.first_viewed_at, effective_viewed_at),
    last_viewed_at = GREATEST(
      coalesce(public.student_question_history.last_viewed_at, effective_viewed_at),
      effective_viewed_at
    ),
    last_exam_id = coalesce(p_exam_id, public.student_question_history.last_exam_id),
    last_subject_id = coalesce(p_subject_id, public.student_question_history.last_subject_id),
    last_topic_id = coalesce(p_topic_id, public.student_question_history.last_topic_id),
    updated_at = now();
END;
$fn$;

CREATE OR REPLACE FUNCTION public.record_student_question_attempted_batch(
  p_user_id uuid,
  p_entries jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $fn$
BEGIN
  IF p_user_id IS NULL OR p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' THEN
    RETURN;
  END IF;

  INSERT INTO public.student_question_history (
    user_id,
    question_id,
    view_count,
    first_viewed_at,
    last_viewed_at,
    attempt_count,
    correct_count,
    incorrect_count,
    last_attempted_at,
    last_answer_status,
    last_exam_id,
    last_subject_id,
    last_topic_id
  )
  SELECT
    p_user_id,
    (item->>'question_id')::bigint,
    1,
    now(),
    now(),
    1,
    CASE WHEN (item->>'is_correct')::boolean THEN 1 ELSE 0 END,
    CASE WHEN (item->>'is_correct')::boolean THEN 0 ELSE 1 END,
    now(),
    CASE WHEN (item->>'is_correct')::boolean THEN 'correct' ELSE 'incorrect' END,
    NULLIF(item->>'exam_id', '')::bigint,
    NULLIF(item->>'subject_id', '')::bigint,
    NULLIF(item->>'topic_id', '')::bigint
  FROM jsonb_array_elements(p_entries) AS item
  WHERE (item->>'question_id') ~ '^\d+$'
  ON CONFLICT (user_id, question_id)
  DO UPDATE SET
    view_count = GREATEST(public.student_question_history.view_count, 1),
    first_viewed_at = coalesce(public.student_question_history.first_viewed_at, now()),
    last_viewed_at = coalesce(public.student_question_history.last_viewed_at, now()),
    attempt_count = public.student_question_history.attempt_count + 1,
    correct_count = public.student_question_history.correct_count + EXCLUDED.correct_count,
    incorrect_count = public.student_question_history.incorrect_count + EXCLUDED.incorrect_count,
    last_attempted_at = now(),
    last_answer_status = EXCLUDED.last_answer_status,
    last_exam_id = coalesce(EXCLUDED.last_exam_id, public.student_question_history.last_exam_id),
    last_subject_id = coalesce(EXCLUDED.last_subject_id, public.student_question_history.last_subject_id),
    last_topic_id = coalesce(EXCLUDED.last_topic_id, public.student_question_history.last_topic_id),
    updated_at = now();
END;
$fn$;

REVOKE ALL ON FUNCTION public.record_student_question_generated(uuid, bigint[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_student_question_viewed(uuid, bigint, timestamptz, bigint, bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_student_question_attempted_batch(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_student_question_generated(uuid, bigint[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_student_question_viewed(uuid, bigint, timestamptz, bigint, bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_student_question_attempted_batch(uuid, jsonb) TO service_role;
