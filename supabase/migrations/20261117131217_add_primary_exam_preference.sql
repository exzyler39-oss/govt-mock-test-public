ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS primary_exam_id bigint
  REFERENCES public.exams(id)
  ON DELETE SET NULL;

COMMENT ON COLUMN public.user_preferences.primary_exam_id IS
  'Exam ID selected as the user dashboard default; valid only while present in user_exam_selections.';
