-- Add indexes for the six foreign keys reported by the Supabase advisor.
-- These indexes improve parent-row update/delete checks and joins without
-- changing application data or RLS behavior. IF NOT EXISTS keeps this safe
-- when the SQL has already been applied manually to a drifted project.

create index if not exists descriptive_submissions_attempt_id_idx
  on public.descriptive_submissions (attempt_id);

create index if not exists descriptive_submissions_blueprint_id_idx
  on public.descriptive_submissions (blueprint_id);

create index if not exists descriptive_submissions_exam_id_idx
  on public.descriptive_submissions (exam_id);

create index if not exists descriptive_submissions_test_id_idx
  on public.descriptive_submissions (test_id);

create index if not exists exam_topics_exam_subject_fk_idx
  on public.exam_topics (exam_id, subject_id);

create index if not exists user_preferences_primary_exam_id_idx
  on public.user_preferences (primary_exam_id);
