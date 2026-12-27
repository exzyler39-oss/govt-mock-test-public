-- Play Together private synchronous mock-test rooms, membership, readiness, and Realtime RLS.
-- Additive migration. Do NOT execute on Production without explicit approval.

create table if not exists public.play_together_rooms (
  id uuid primary key default gen_random_uuid(),
  room_code text not null unique,
  host_user_id uuid not null references auth.users(id) on delete cascade,
  exam_id bigint not null references public.exams(id) on delete restrict,
  exam_slug text not null,
  exam_name text not null,
  test_id bigint not null references public.tests(id) on delete restrict,
  mock_identifier text not null,
  test_title text not null,
  duration_seconds integer not null check (duration_seconds > 0),
  status text not null default 'waiting'
    check (status in ('waiting', 'in_progress', 'completed', 'cancelled', 'expired')),
  max_participants integer not null default 3 check (max_participants between 2 and 3),
  min_participants integer not null default 2 check (min_participants = 2),
  expires_at timestamptz not null,
  started_at timestamptz,
  ends_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint play_together_rooms_code_format_check
    check (room_code ~ '^GMT[A-Z0-9]{4,12}$'),
  constraint play_together_rooms_labels_check
    check (
      length(trim(exam_slug)) > 0
      and length(trim(exam_name)) > 0
      and length(trim(mock_identifier)) > 0
      and length(trim(test_title)) > 0
    ),
  constraint play_together_rooms_lifecycle_check
    check (
      (status = 'waiting' and started_at is null and ends_at is null and completed_at is null and cancelled_at is null)
      or (status = 'in_progress' and started_at is not null and ends_at is not null and ends_at > started_at and completed_at is null and cancelled_at is null)
      or (status = 'completed' and started_at is not null and ends_at is not null and completed_at is not null and cancelled_at is null)
      or (status = 'cancelled' and cancelled_at is not null and started_at is null)
      or (status = 'expired' and started_at is null and completed_at is null and cancelled_at is null)
    )
);

create table if not exists public.play_together_participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.play_together_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (length(trim(display_name)) between 1 and 80),
  role text not null default 'member' check (role in ('host', 'member')),
  is_ready boolean not null default false,
  participation_state text not null default 'joined'
    check (participation_state in ('joined', 'in_test', 'completed', 'left', 'abandoned')),
  attempt_id uuid references public.test_attempts(id) on delete set null,
  submission_key uuid,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  last_seen_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint play_together_participants_room_user_unique unique (room_id, user_id)
);

create index if not exists idx_play_together_rooms_host_status
  on public.play_together_rooms (host_user_id, status);

create index if not exists idx_play_together_rooms_waiting_expires
  on public.play_together_rooms (expires_at)
  where (status = 'waiting');

create index if not exists idx_play_together_participants_user_state
  on public.play_together_participants (user_id, participation_state);

create index if not exists idx_play_together_participants_room_state_joined
  on public.play_together_participants (room_id, participation_state, joined_at);

create unique index if not exists play_together_participants_attempt_uidx
  on public.play_together_participants (attempt_id)
  where (attempt_id is not null);

create unique index if not exists play_together_participants_one_host_uidx
  on public.play_together_participants (room_id)
  where (role = 'host' and participation_state in ('joined', 'in_test', 'completed'));

create or replace function public.touch_play_together_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_play_together_rooms_updated_at on public.play_together_rooms;
create trigger trg_play_together_rooms_updated_at
  before update on public.play_together_rooms
  for each row execute function public.touch_play_together_updated_at();

drop trigger if exists trg_play_together_participants_updated_at on public.play_together_participants;
create trigger trg_play_together_participants_updated_at
  before update on public.play_together_participants
  for each row execute function public.touch_play_together_updated_at();

create or replace function public.is_play_together_room_member(
  p_room_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    p_room_id is not null
    and p_user_id is not null
    and exists (
      select 1
      from public.play_together_participants part
      where part.room_id = p_room_id
        and part.user_id = p_user_id
        and part.participation_state in ('joined', 'in_test', 'completed')
    );
$$;

revoke all on function public.is_play_together_room_member(uuid, uuid) from public, anon;
grant execute on function public.is_play_together_room_member(uuid, uuid) to authenticated, service_role;

create or replace function public.is_user_eligible_for_play_together(
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    p_user_id is not null
    and exists (
      select 1
      from public.subscriptions s
      join public.plans p on p.id = s.plan_id
      where s.user_id = p_user_id
        and lower(s.status) = 'active'
        and lower(p.code) in ('plus', 'pro')
        and (s.start_date is null or s.start_date <= now() + interval '5 seconds')
        and (s.end_date is null or s.end_date > now())
    )
    and (
      public.has_active_premium_entitlement(p_user_id)
      or exists (
        select 1
        from public.user_entitlements ue
        where ue.user_id = p_user_id
          and lower(ue.entitlement_type) = 'premium'
          and lower(ue.status) = 'active'
          and ue.starts_at <= now() + interval '5 seconds'
          and (ue.expires_at is null or ue.expires_at > now())
      )
    );
$$;

revoke all on function public.is_user_eligible_for_play_together(uuid) from public, anon, authenticated;
grant execute on function public.is_user_eligible_for_play_together(uuid) to service_role;

create or replace function public.expire_stale_play_together_rooms()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_expired_count integer := 0;
begin
  update public.play_together_rooms
  set status = 'expired'
  where status = 'waiting'
    and expires_at <= now();

  get diagnostics v_expired_count = row_count;
  return v_expired_count;
end;
$$;

revoke all on function public.expire_stale_play_together_rooms() from public, anon, authenticated;
grant execute on function public.expire_stale_play_together_rooms() to service_role;

create or replace function public.create_play_together_room(
  p_host_user_id uuid,
  p_room_code text,
  p_exam_id bigint,
  p_exam_slug text,
  p_exam_name text,
  p_test_id bigint,
  p_mock_identifier text,
  p_test_title text,
  p_duration_seconds integer,
  p_display_name text,
  p_expires_minutes integer default 120
)
returns public.play_together_rooms
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.play_together_rooms%rowtype;
  v_existing_code text;
  v_clean_code text := upper(trim(coalesce(p_room_code, '')));
  v_clean_name text := left(regexp_replace(trim(coalesce(p_display_name, '')), '\s+', ' ', 'g'), 80);
  v_expiry_minutes integer := greatest(15, least(coalesce(p_expires_minutes, 120), 240));
begin
  if p_host_user_id is null then
    raise exception 'Authentication required';
  end if;
  if v_clean_code !~ '^GMT[A-Z0-9]{4,12}$' then
    raise exception 'Invalid room code format';
  end if;
  if p_exam_id is null or p_test_id is null or coalesce(p_duration_seconds, 0) <= 0 then
    raise exception 'A valid exam and mock test are required';
  end if;
  if length(v_clean_name) = 0 then
    v_clean_name := 'Student';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pt_user:' || p_host_user_id::text, 0));

  perform public.expire_stale_play_together_rooms();

  if not public.is_user_eligible_for_play_together(p_host_user_id) then
    raise exception 'Active Plus or Pro subscription required for Play Together';
  end if;

  if not public.can_user_access_test(p_host_user_id, p_test_id) then
    raise exception 'Selected mock test is not accessible for your account';
  end if;

  select r.room_code
    into v_existing_code
  from public.play_together_participants part
  join public.play_together_rooms r on r.id = part.room_id
  where part.user_id = p_host_user_id
    and part.participation_state in ('joined', 'in_test')
    and (
      r.status = 'waiting'
      or (r.status = 'in_progress' and (r.ends_at is null or r.ends_at > now()))
    )
  limit 1;

  if v_existing_code is not null then
    raise exception 'You already have an active Play Together room (%)', v_existing_code;
  end if;

  insert into public.play_together_rooms (
    room_code,
    host_user_id,
    exam_id,
    exam_slug,
    exam_name,
    test_id,
    mock_identifier,
    test_title,
    duration_seconds,
    status,
    max_participants,
    min_participants,
    expires_at
  ) values (
    v_clean_code,
    p_host_user_id,
    p_exam_id,
    trim(p_exam_slug),
    trim(p_exam_name),
    p_test_id,
    trim(p_mock_identifier),
    trim(p_test_title),
    p_duration_seconds,
    'waiting',
    3,
    2,
    now() + make_interval(mins => v_expiry_minutes)
  )
  returning * into v_room;

  insert into public.play_together_participants (
    room_id,
    user_id,
    display_name,
    role,
    is_ready,
    participation_state,
    joined_at,
    last_seen_at
  ) values (
    v_room.id,
    p_host_user_id,
    v_clean_name,
    'host',
    false,
    'joined',
    now(),
    now()
  );

  return v_room;
end;
$$;

revoke all on function public.create_play_together_room(uuid, text, bigint, text, text, bigint, text, text, integer, text, integer) from public, anon, authenticated;
grant execute on function public.create_play_together_room(uuid, text, bigint, text, text, bigint, text, text, integer, text, integer) to service_role;

create or replace function public.join_play_together_room(
  p_user_id uuid,
  p_room_code text,
  p_display_name text
)
returns public.play_together_rooms
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.play_together_rooms%rowtype;
  v_existing public.play_together_participants%rowtype;
  v_other_code text;
  v_joined_count integer;
  v_clean_code text := upper(trim(coalesce(p_room_code, '')));
  v_clean_name text := left(regexp_replace(trim(coalesce(p_display_name, '')), '\s+', ' ', 'g'), 80);
begin
  if p_user_id is null then
    raise exception 'Authentication required';
  end if;
  if v_clean_code !~ '^GMT[A-Z0-9]{4,12}$' then
    raise exception 'Invalid room code';
  end if;
  if length(v_clean_name) = 0 then
    v_clean_name := 'Student';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pt_user:' || p_user_id::text, 0));

  if not public.is_user_eligible_for_play_together(p_user_id) then
    raise exception 'Active Plus or Pro subscription required for Play Together';
  end if;

  select *
    into v_room
  from public.play_together_rooms
  where room_code = v_clean_code
  for update;

  if v_room.id is null then
    raise exception 'Room not found';
  end if;

  if v_room.status = 'waiting' and v_room.expires_at <= now() then
    raise exception 'This waiting room has expired';
  end if;

  if v_room.status = 'expired' then
    raise exception 'This waiting room has expired';
  elsif v_room.status = 'cancelled' then
    raise exception 'This room was cancelled by the host';
  elsif v_room.status = 'completed' then
    raise exception 'This Play Together session has already completed';
  elsif v_room.status = 'in_progress' then
    raise exception 'Test already in progress — new participants cannot join';
  elsif v_room.status <> 'waiting' then
    raise exception 'This room is not accepting new participants';
  end if;

  if not public.can_user_access_test(p_user_id, v_room.test_id) then
    raise exception 'Your account does not have access to this mock test';
  end if;

  select r.room_code
    into v_other_code
  from public.play_together_participants part
  join public.play_together_rooms r on r.id = part.room_id
  where part.user_id = p_user_id
    and part.room_id <> v_room.id
    and part.participation_state in ('joined', 'in_test')
    and (
      r.status = 'waiting'
      or (r.status = 'in_progress' and (r.ends_at is null or r.ends_at > now()))
    )
  limit 1;

  if v_other_code is not null then
    raise exception 'Leave or finish your active room (%) before joining another room', v_other_code;
  end if;

  select *
    into v_existing
  from public.play_together_participants
  where room_id = v_room.id
    and user_id = p_user_id
  for update;

  if v_existing.id is not null and v_existing.participation_state = 'joined' then
    update public.play_together_participants
    set last_seen_at = now()
    where id = v_existing.id;
    return v_room;
  end if;

  select count(*)
    into v_joined_count
  from public.play_together_participants
  where room_id = v_room.id
    and participation_state = 'joined';

  if v_joined_count >= v_room.max_participants then
    raise exception 'Room is full (maximum 3 students)';
  end if;

  if v_existing.id is not null then
    update public.play_together_participants
    set
      display_name = v_clean_name,
      role = 'member',
      is_ready = false,
      participation_state = 'joined',
      left_at = null,
      joined_at = now(),
      last_seen_at = now()
    where id = v_existing.id;
  else
    insert into public.play_together_participants (
      room_id,
      user_id,
      display_name,
      role,
      is_ready,
      participation_state,
      joined_at,
      last_seen_at
    ) values (
      v_room.id,
      p_user_id,
      v_clean_name,
      'member',
      false,
      'joined',
      now(),
      now()
    );
  end if;

  return v_room;
end;
$$;

revoke all on function public.join_play_together_room(uuid, text, text) from public, anon, authenticated;
grant execute on function public.join_play_together_room(uuid, text, text) to service_role;

create or replace function public.set_play_together_ready(
  p_user_id uuid,
  p_room_id uuid,
  p_is_ready boolean
)
returns public.play_together_rooms
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.play_together_rooms%rowtype;
  v_updated integer := 0;
begin
  if p_user_id is null or p_room_id is null or p_is_ready is null then
    raise exception 'Valid participant, room, and readiness state are required';
  end if;

  if not public.is_user_eligible_for_play_together(p_user_id) then
    raise exception 'Active Plus or Pro subscription required for Play Together';
  end if;

  select *
    into v_room
  from public.play_together_rooms
  where id = p_room_id
  for update;

  if v_room.id is null then
    raise exception 'Room not found';
  end if;

  if v_room.status = 'waiting' and v_room.expires_at <= now() then
    raise exception 'This waiting room has expired';
  end if;

  if v_room.status <> 'waiting' then
    raise exception 'Readiness can only be updated while the room is waiting';
  end if;

  update public.play_together_participants
  set is_ready = p_is_ready,
      last_seen_at = now()
  where room_id = p_room_id
    and user_id = p_user_id
    and participation_state = 'joined';

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'You are not an active waiting participant in this room';
  end if;

  return v_room;
end;
$$;

revoke all on function public.set_play_together_ready(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_play_together_ready(uuid, uuid, boolean) to service_role;

create or replace function public.leave_play_together_room(
  p_user_id uuid,
  p_room_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.play_together_rooms%rowtype;
  v_part public.play_together_participants%rowtype;
  v_next_host public.play_together_participants%rowtype;
  v_new_host_user_id uuid := null;
  v_new_room_status text;
begin
  if p_user_id is null or p_room_id is null then
    raise exception 'User and room ID are required';
  end if;

  select *
    into v_room
  from public.play_together_rooms
  where id = p_room_id
  for update;

  if v_room.id is null then
    raise exception 'Room not found';
  end if;

  select *
    into v_part
  from public.play_together_participants
  where room_id = p_room_id
    and user_id = p_user_id
  for update;

  if v_part.id is null then
    raise exception 'You are not a participant in this room';
  end if;

  if v_room.status = 'waiting' then
    if v_part.participation_state <> 'joined' then
      return jsonb_build_object(
        'room_id', v_room.id,
        'status', v_room.status,
        'host_user_id', v_room.host_user_id,
        'already_left', true
      );
    end if;

    update public.play_together_participants
    set participation_state = 'left',
        role = 'member',
        is_ready = false,
        left_at = now(),
        last_seen_at = now()
    where id = v_part.id;

    if v_part.role = 'host' then
      select *
        into v_next_host
      from public.play_together_participants
      where room_id = p_room_id
        and participation_state = 'joined'
      order by joined_at asc
      limit 1
      for update;

      if v_next_host.id is not null then
        update public.play_together_participants
        set role = 'host'
        where id = v_next_host.id;

        update public.play_together_rooms
        set host_user_id = v_next_host.user_id
        where id = p_room_id;

        v_new_host_user_id := v_next_host.user_id;
        v_new_room_status := 'waiting';
      else
        update public.play_together_rooms
        set status = 'cancelled',
            cancelled_at = now()
        where id = p_room_id;

        v_new_room_status := 'cancelled';
      end if;
    else
      v_new_host_user_id := v_room.host_user_id;
      v_new_room_status := v_room.status;
    end if;

    return jsonb_build_object(
      'room_id', v_room.id,
      'status', v_new_room_status,
      'host_user_id', v_new_host_user_id,
      'already_left', false
    );
  end if;

  -- While in progress, exiting/disconnecting must NOT destroy the room or affect others.
  if v_room.status = 'in_progress' then
    update public.play_together_participants
    set last_seen_at = now()
    where id = v_part.id;

    return jsonb_build_object(
      'room_id', v_room.id,
      'status', v_room.status,
      'host_user_id', v_room.host_user_id,
      'already_left', false,
      'in_progress', true
    );
  end if;

  return jsonb_build_object(
    'room_id', v_room.id,
    'status', v_room.status,
    'host_user_id', v_room.host_user_id,
    'already_left', true
  );
end;
$$;

revoke all on function public.leave_play_together_room(uuid, uuid) from public, anon, authenticated;
grant execute on function public.leave_play_together_room(uuid, uuid) to service_role;

create or replace function public.cancel_play_together_room(
  p_user_id uuid,
  p_room_id uuid
)
returns public.play_together_rooms
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.play_together_rooms%rowtype;
begin
  if p_user_id is null or p_room_id is null then
    raise exception 'User and room ID are required';
  end if;

  select *
    into v_room
  from public.play_together_rooms
  where id = p_room_id
  for update;

  if v_room.id is null then
    raise exception 'Room not found';
  end if;

  if v_room.host_user_id <> p_user_id then
    raise exception 'Only the room host can cancel this room';
  end if;

  if v_room.status = 'cancelled' then
    return v_room;
  end if;

  if v_room.status <> 'waiting' then
    raise exception 'Only waiting rooms can be cancelled';
  end if;

  update public.play_together_rooms
  set status = 'cancelled',
      cancelled_at = now()
  where id = p_room_id
  returning * into v_room;

  return v_room;
end;
$$;

revoke all on function public.cancel_play_together_room(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cancel_play_together_room(uuid, uuid) to service_role;

create or replace function public.start_play_together_room(
  p_user_id uuid,
  p_room_id uuid
)
returns public.play_together_rooms
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.play_together_rooms%rowtype;
  v_joined_count integer := 0;
  v_not_ready_count integer := 0;
  v_ineligible_count integer := 0;
  v_started_at timestamptz;
  v_ends_at timestamptz;
begin
  if p_user_id is null or p_room_id is null then
    raise exception 'Host user and room ID are required';
  end if;

  if not public.is_user_eligible_for_play_together(p_user_id) then
    raise exception 'Active Plus or Pro subscription required to start Play Together';
  end if;

  select *
    into v_room
  from public.play_together_rooms
  where id = p_room_id
  for update;

  if v_room.id is null then
    raise exception 'Room not found';
  end if;

  if v_room.host_user_id <> p_user_id then
    raise exception 'Only the room host can start the test';
  end if;

  if v_room.status = 'in_progress' then
    return v_room;
  end if;

  if v_room.status = 'waiting' and v_room.expires_at <= now() then
    raise exception 'This waiting room has expired';
  end if;

  if v_room.status <> 'waiting' then
    raise exception 'This room cannot be started in its current state (%)', v_room.status;
  end if;

  -- Lock joined participant rows consistently before computing readiness and eligibility.
  perform 1
  from public.play_together_participants
  where room_id = p_room_id
    and participation_state = 'joined'
  for update;

  select
    count(*),
    count(*) filter (where is_ready is false),
    count(*) filter (
      where not public.is_user_eligible_for_play_together(user_id)
         or not public.can_user_access_test(user_id, v_room.test_id)
    )
    into v_joined_count, v_not_ready_count, v_ineligible_count
  from public.play_together_participants
  where room_id = p_room_id
    and participation_state = 'joined';

  if v_joined_count < v_room.min_participants then
    raise exception 'At least 2 participants are required to start';
  end if;

  if v_joined_count > v_room.max_participants then
    raise exception 'Room participant limit exceeded';
  end if;

  if v_not_ready_count > 0 then
    raise exception 'All participants must mark Ready before starting';
  end if;

  if v_ineligible_count > 0 then
    raise exception 'Every participant must hold an active Plus or Pro subscription and valid test access';
  end if;

  v_started_at := now();
  v_ends_at := v_started_at + make_interval(secs => v_room.duration_seconds);

  update public.play_together_rooms
  set status = 'in_progress',
      started_at = v_started_at,
      ends_at = v_ends_at
  where id = p_room_id
  returning * into v_room;

  update public.play_together_participants
  set participation_state = 'in_test',
      last_seen_at = now()
  where room_id = p_room_id
    and participation_state = 'joined';

  return v_room;
end;
$$;

revoke all on function public.start_play_together_room(uuid, uuid) from public, anon, authenticated;
grant execute on function public.start_play_together_room(uuid, uuid) to service_role;

alter table public.play_together_rooms enable row level security;
alter table public.play_together_participants enable row level security;

revoke all on table public.play_together_rooms from public, anon, authenticated;
revoke all on table public.play_together_participants from public, anon, authenticated;

grant select on table public.play_together_rooms to authenticated;
grant select (
  id,
  room_id,
  user_id,
  display_name,
  role,
  is_ready,
  participation_state,
  joined_at,
  left_at,
  last_seen_at,
  completed_at,
  updated_at
) on table public.play_together_participants to authenticated;

grant all on table public.play_together_rooms to service_role;
grant all on table public.play_together_participants to service_role;

drop policy if exists play_together_rooms_member_select on public.play_together_rooms;
create policy play_together_rooms_member_select
  on public.play_together_rooms
  for select
  to authenticated
  using (public.is_play_together_room_member(id, auth.uid()));

drop policy if exists play_together_participants_member_select on public.play_together_participants;
create policy play_together_participants_member_select
  on public.play_together_participants
  for select
  to authenticated
  using (public.is_play_together_room_member(room_id, auth.uid()));

alter table public.play_together_rooms replica identity full;
alter table public.play_together_participants replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.play_together_rooms;
exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.play_together_participants;
exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;

comment on table public.play_together_rooms is
  'Private 2-3 student synchronized mock-test rooms for Plus and Pro subscribers.';

comment on table public.play_together_participants is
  'Membership, readiness, ownership, and independent attempt linkage for Play Together rooms.';
