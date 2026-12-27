CREATE TABLE public.attempt_question_timings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.test_attempts(id) ON DELETE CASCADE,
  question_id bigint NOT NULL,
  section_key text NOT NULL,
  section_name text NOT NULL,
  active_time_seconds integer NOT NULL DEFAULT 0
    CHECK (active_time_seconds >= 0),
  visit_count integer NOT NULL DEFAULT 1
    CHECK (visit_count >= 0),
  first_viewed_at timestamptz,
  last_viewed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attempt_question_timings_attempt_question_unique
    UNIQUE (attempt_id, question_id),
  CONSTRAINT attempt_question_timings_view_range_check
    CHECK (
      (visit_count = 0 AND first_viewed_at IS NULL)
      OR (
        visit_count > 0
        AND first_viewed_at IS NOT NULL
        AND first_viewed_at <= last_viewed_at
      )
    )
);

CREATE INDEX attempt_question_timings_question_idx
  ON public.attempt_question_timings (question_id);

CREATE TABLE public.attempt_timing_checkpoints (
  checkpoint_id uuid PRIMARY KEY,
  attempt_id uuid NOT NULL REFERENCES public.test_attempts(id) ON DELETE CASCADE,
  question_id bigint NOT NULL,
  section_key text NOT NULL,
  section_name text NOT NULL,
  active_time_seconds integer NOT NULL CHECK (active_time_seconds >= 0),
  visit_count integer NOT NULL CHECK (visit_count IN (0, 1)),
  first_viewed_at timestamptz,
  last_viewed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attempt_timing_checkpoints_visit_check
    CHECK (
      (visit_count = 0 AND first_viewed_at IS NULL)
      OR (visit_count = 1 AND first_viewed_at IS NOT NULL)
    ),
  CONSTRAINT attempt_timing_checkpoints_range_check
    CHECK (
      first_viewed_at IS NULL
      OR first_viewed_at <= last_viewed_at
    )
);

CREATE INDEX attempt_timing_checkpoints_attempt_idx
  ON public.attempt_timing_checkpoints (attempt_id);

ALTER TABLE public.attempt_question_timings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempt_timing_checkpoints ENABLE ROW LEVEL SECURITY;

CREATE POLICY attempt_question_timings_select_own
  ON public.attempt_question_timings
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.test_attempts AS attempt
      WHERE attempt.id = attempt_question_timings.attempt_id
        AND attempt.user_id = (SELECT auth.uid())
    )
  );

REVOKE ALL ON TABLE public.attempt_question_timings
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.attempt_question_timings TO authenticated;
GRANT ALL ON TABLE public.attempt_question_timings TO service_role;

REVOKE ALL ON TABLE public.attempt_timing_checkpoints
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.attempt_timing_checkpoints TO service_role;

CREATE OR REPLACE FUNCTION public.save_attempt_timing_checkpoint(
  p_checkpoint_id uuid,
  p_attempt_id uuid,
  p_question_id bigint,
  p_section_key text,
  p_section_name text,
  p_active_time_seconds integer,
  p_visit_count integer,
  p_first_viewed_at timestamptz,
  p_last_viewed_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  inserted_count integer;
  existing_checkpoint public.attempt_timing_checkpoints%ROWTYPE;
BEGIN
  IF p_question_id <= 0
    OR p_section_key = ''
    OR p_section_name = ''
    OR p_active_time_seconds < 0
    OR p_visit_count NOT IN (0, 1)
    OR p_last_viewed_at IS NULL
    OR (p_visit_count = 0 AND p_first_viewed_at IS NOT NULL)
    OR (p_visit_count = 1 AND p_first_viewed_at IS NULL)
    OR (
      p_first_viewed_at IS NOT NULL
      AND p_first_viewed_at > p_last_viewed_at
    )
  THEN
    RAISE EXCEPTION 'Invalid attempt timing checkpoint.'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.attempt_timing_checkpoints (
    checkpoint_id,
    attempt_id,
    question_id,
    section_key,
    section_name,
    active_time_seconds,
    visit_count,
    first_viewed_at,
    last_viewed_at
  )
  VALUES (
    p_checkpoint_id,
    p_attempt_id,
    p_question_id,
    p_section_key,
    p_section_name,
    p_active_time_seconds,
    p_visit_count,
    p_first_viewed_at,
    p_last_viewed_at
  )
  ON CONFLICT (checkpoint_id) DO NOTHING;

  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count = 0 THEN
    SELECT *
    INTO existing_checkpoint
    FROM public.attempt_timing_checkpoints
    WHERE checkpoint_id = p_checkpoint_id;

    IF existing_checkpoint.attempt_id IS DISTINCT FROM p_attempt_id
      OR existing_checkpoint.question_id IS DISTINCT FROM p_question_id
      OR existing_checkpoint.section_key IS DISTINCT FROM p_section_key
      OR existing_checkpoint.section_name IS DISTINCT FROM p_section_name
      OR existing_checkpoint.active_time_seconds
        IS DISTINCT FROM p_active_time_seconds
      OR existing_checkpoint.visit_count IS DISTINCT FROM p_visit_count
      OR existing_checkpoint.first_viewed_at IS DISTINCT FROM p_first_viewed_at
      OR existing_checkpoint.last_viewed_at IS DISTINCT FROM p_last_viewed_at
    THEN
      RAISE EXCEPTION 'Checkpoint identifier was reused with different data.'
        USING ERRCODE = '23505';
    END IF;

    RETURN true;
  END IF;

  INSERT INTO public.attempt_section_timings (
    attempt_id,
    section_key,
    section_name,
    active_time_seconds,
    last_active_at
  )
  VALUES (
    p_attempt_id,
    p_section_key,
    p_section_name,
    p_active_time_seconds,
    p_last_viewed_at
  )
  ON CONFLICT (attempt_id, section_key)
  DO UPDATE SET
    section_name = EXCLUDED.section_name,
    active_time_seconds =
      public.attempt_section_timings.active_time_seconds
      + EXCLUDED.active_time_seconds,
    last_active_at = GREATEST(
      public.attempt_section_timings.last_active_at,
      EXCLUDED.last_active_at
    ),
    updated_at = now();

  INSERT INTO public.attempt_question_timings (
    attempt_id,
    question_id,
    section_key,
    section_name,
    active_time_seconds,
    visit_count,
    first_viewed_at,
    last_viewed_at
  )
  VALUES (
    p_attempt_id,
    p_question_id,
    p_section_key,
    p_section_name,
    p_active_time_seconds,
    p_visit_count,
    p_first_viewed_at,
    p_last_viewed_at
  )
  ON CONFLICT (attempt_id, question_id)
  DO UPDATE SET
    section_key = EXCLUDED.section_key,
    section_name = EXCLUDED.section_name,
    active_time_seconds =
      public.attempt_question_timings.active_time_seconds
      + EXCLUDED.active_time_seconds,
    visit_count =
      public.attempt_question_timings.visit_count + EXCLUDED.visit_count,
    first_viewed_at = LEAST(
      public.attempt_question_timings.first_viewed_at,
      COALESCE(
        EXCLUDED.first_viewed_at,
        public.attempt_question_timings.first_viewed_at
      )
    ),
    last_viewed_at = GREATEST(
      public.attempt_question_timings.last_viewed_at,
      EXCLUDED.last_viewed_at
    ),
    updated_at = now();

  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_attempt_timing_checkpoint(
  uuid, uuid, bigint, text, text, integer, integer, timestamptz, timestamptz
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_attempt_timing_checkpoint(
  uuid, uuid, bigint, text, text, integer, integer, timestamptz, timestamptz
) TO service_role;
