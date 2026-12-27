-- Add soft attempt abandonment support compatible with the production
-- public.test_attempts TEXT status column and lifecycle timestamp constraints.
-- Do NOT execute automatically on production without explicit approval.

alter table public.test_attempts
  add column if not exists abandoned_at timestamptz;

alter table public.test_attempts
  drop constraint if exists test_attempts_status_check;

alter table public.test_attempts
  drop constraint if exists test_attempts_status_timestamps_check;

alter table public.test_attempts
  add constraint test_attempts_status_check
  check (status in ('in_progress', 'completed', 'abandoned'));

alter table public.test_attempts
  add constraint test_attempts_status_timestamps_check
  check (
    (
      status = 'in_progress'
      and started_at is not null
      and submitted_at is null
      and abandoned_at is null
    )
    or (
      status = 'completed'
      and submitted_at is not null
      and abandoned_at is null
    )
    or (
      status = 'abandoned'
      and started_at is not null
      and submitted_at is null
      and abandoned_at is not null
    )
  );

comment on column public.test_attempts.abandoned_at is
  'Server timestamp when an in-progress attempt was explicitly abandoned by its owner.';

-- Enforce at most one active in-progress attempt per student and test even
-- under concurrent start requests, while allowing unlimited completed and
-- abandoned attempts.
create unique index if not exists test_attempts_one_in_progress_per_user_test_idx
  on public.test_attempts (user_id, test_id)
  where (status = 'in_progress');
