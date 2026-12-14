alter table public.roster_live_participants
  add column if not exists removed_at timestamptz;
alter table public.roster_live_rooms
  add column if not exists question_started_at timestamptz;

create or replace function public.roster_join_live_room(p_code text, p_name text, p_participant uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  room_row public.roster_live_rooms;
  profile_id uuid;
  email_value text;
  participant_row public.roster_live_participants;
begin
  if nullif(trim(p_name), '') is null then raise exception 'Enter your name to join'; end if;
  select * into room_row from public.roster_live_rooms where code = upper(trim(p_code)) for update;
  if not found or room_row.status = 'ended' then raise exception 'Room not found or ended'; end if;

  profile_id := public.current_profile_id();
  email_value := public.current_profile_email();
  if not room_row.open_join and (email_value is null or not exists (
    select 1 from public.roster_entries r
    where r.teacher_id = room_row.teacher_id and lower(r.student_email) = email_value
  )) then
    raise exception 'Sign in with the email on your instructor roster to join this room';
  end if;

  if exists (
    select 1 from public.roster_live_participants p
    where p.room_code = room_row.code and p.removed_at is not null
      and ((profile_id is not null and p.student_id = profile_id) or (profile_id is null and p.id = p_participant))
  ) then raise exception 'The instructor removed you from this live classroom'; end if;

  if profile_id is not null then
    select * into participant_row from public.roster_live_participants p
    where p.room_code = room_row.code and p.student_id = profile_id and p.left_at is null
    order by p.joined_at desc limit 1 for update;
  elsif p_participant is not null then
    select * into participant_row from public.roster_live_participants p
    where p.room_code = room_row.code and p.id = p_participant
      and p.student_id is null and p.left_at is null for update;
  end if;

  if participant_row.id is null then
    insert into public.roster_live_participants(room_code, student_id, student_email, display_name)
    values (room_row.code, profile_id, coalesce(email_value, ''), left(trim(p_name), 80))
    returning * into participant_row;
    update public.roster_live_rooms set participant_count = participant_count + 1, updated_at = now()
    where code = room_row.code;
  else
    update public.roster_live_participants
    set display_name = left(trim(p_name), 80), student_email = coalesce(email_value, student_email)
    where id = participant_row.id returning * into participant_row;
  end if;

  return jsonb_build_object('participantId', participant_row.id, 'studentName', participant_row.display_name);
end;
$$;

create or replace function public.roster_get_my_live_participant(p_code text, p_participant uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  participant_row public.roster_live_participants;
  room_open boolean;
begin
  select * into participant_row from public.roster_live_participants
  where id = p_participant and room_code = upper(trim(p_code));
  if not found then return null; end if;
  if participant_row.student_id is not null and participant_row.student_id <> public.current_profile_id() then
    raise exception 'Participant identity does not match';
  end if;
  if participant_row.student_id is null then
    select open_join into room_open from public.roster_live_rooms where code = participant_row.room_code;
    if not coalesce(room_open, false) then raise exception 'Room does not allow name-only join'; end if;
  end if;
  if participant_row.removed_at is not null then return jsonb_build_object('removed', true); end if;
  return to_jsonb(participant_row);
end;
$$;

create or replace function public.roster_submit_live_answer(p_code text, p_participant uuid, p_question integer, p_response jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  room_row public.roster_live_rooms;
  participant_row public.roster_live_participants;
  key_questions jsonb;
  question_row jsonb;
  correct_value jsonb;
  new_responses jsonb;
  expected_question integer;
  accepted_values jsonb;
  response_values text[];
  correct_values text[];
  answer_correct boolean := false;
  show_feedback boolean := false;
  points numeric := 0;
  awarded_points numeric := 0;
  time_limit numeric := 20;
  elapsed_seconds numeric := 20;
  remaining_ratio numeric := 0;
  stored_entry jsonb;
begin
  select * into room_row from public.roster_live_rooms where code = upper(trim(p_code));
  if not found or room_row.status <> 'active' then raise exception 'Room is not active'; end if;
  select * into participant_row from public.roster_live_participants
  where id = p_participant and room_code = room_row.code and left_at is null and removed_at is null;
  if not found then raise exception 'Participant is not registered in this room'; end if;
  if participant_row.student_id is not null and participant_row.student_id <> public.current_profile_id() then
    raise exception 'Participant identity does not match';
  end if;
  if participant_row.student_id is null and not room_row.open_join then raise exception 'Room does not allow name-only join'; end if;

  select questions into key_questions from public.roster_live_room_keys where code = room_row.code;
  if p_question < 0 or p_question >= jsonb_array_length(key_questions) or p_response is null then raise exception 'Invalid answer'; end if;
  new_responses := participant_row.responses;
  if new_responses ? p_question::text then return jsonb_build_object('locked', true); end if;
  if room_row.mode = 'student_paced' then
    expected_question := 0;
    while new_responses ? expected_question::text loop expected_question := expected_question + 1; end loop;
  else
    expected_question := room_row.current_index;
  end if;
  if p_question <> expected_question then raise exception 'Answer the current question'; end if;

  question_row := key_questions->p_question;
  correct_value := question_row->'correctAnswer';
  points := coalesce(nullif(question_row->>'points', '')::numeric, 1);
  awarded_points := points;
  if question_row->>'type' = 'challenge' then
    time_limit := greatest(5, coalesce(nullif(question_row->>'timeLimitSec', '')::numeric, 20));
    elapsed_seconds := case when room_row.question_started_at is null then time_limit
      else greatest(0, least(time_limit, extract(epoch from (now() - room_row.question_started_at)))) end;
  end if;
  show_feedback := coalesce((room_row.settings->>'showFeedbackImmediately')::boolean, false);
  if correct_value is not null and correct_value <> 'null'::jsonb then
    if question_row->>'type' = 'short_answer' then
      accepted_values := coalesce(nullif(question_row->'acceptedAnswers', '[]'::jsonb), jsonb_build_array(correct_value));
      answer_correct := exists (
        select 1 from jsonb_array_elements_text(accepted_values) accepted(value)
        where lower(trim(accepted.value)) = lower(trim(p_response #>> '{}'))
      );
    elsif jsonb_typeof(correct_value) = 'array' or jsonb_typeof(p_response) = 'array' then
      select array_agg(value order by value) into response_values
      from jsonb_array_elements_text(case when jsonb_typeof(p_response) = 'array' then p_response else jsonb_build_array(p_response) end) valueset(value);
      select array_agg(value order by value) into correct_values
      from jsonb_array_elements_text(case when jsonb_typeof(correct_value) = 'array' then correct_value else jsonb_build_array(correct_value) end) valueset(value);
      answer_correct := coalesce(response_values = correct_values, false);
    else
      answer_correct := p_response = correct_value;
      if not answer_correct and (p_response #>> '{}') ~ '^-?[0-9]+(\.[0-9]+)?$' and (question_row->>'correctAnswer') ~ '^-?[0-9]+(\.[0-9]+)?$' then
        answer_correct := (p_response #>> '{}')::numeric = (question_row->>'correctAnswer')::numeric;
      end if;
    end if;
  end if;
  if answer_correct and question_row->>'type' = 'challenge' then
    remaining_ratio := greatest(0, (time_limit - elapsed_seconds) / time_limit);
    awarded_points := points + round(points * 0.5 * remaining_ratio);
  elsif not answer_correct then
    awarded_points := 0;
  end if;

  stored_entry := jsonb_build_object(
    'response', p_response,
    'isCorrect', case when show_feedback then answer_correct else null end,
    'awardedPoints', awarded_points,
    'elapsedSec', elapsed_seconds,
    'answeredAt', now()
  );
  new_responses := jsonb_set(new_responses, array[p_question::text], stored_entry, true);
  update public.roster_live_participants set responses = new_responses where id = participant_row.id;

  return jsonb_build_object(
    'locked', false,
    'feedback', case when show_feedback then jsonb_build_object(
      'isCorrect', answer_correct,
      'awardedPoints', awarded_points,
      'explanation', coalesce(question_row->>'explanation', '')
    ) else null end
  );
end;
$$;

create or replace function public.roster_teacher_remove_live_participant(p_code text, p_participant uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  room_row public.roster_live_rooms;
  participant_row public.roster_live_participants;
begin
  select * into room_row
  from public.roster_live_rooms
  where code = upper(trim(p_code))
  for update;

  if not found then raise exception 'Live room not found'; end if;
  if room_row.teacher_id is distinct from public.current_profile_id() then
    raise exception 'Only the teacher who owns this room can remove participants';
  end if;
  if room_row.status = 'ended' then raise exception 'This live room has ended'; end if;

  select * into participant_row
  from public.roster_live_participants
  where id = p_participant and room_code = room_row.code
  for update;

  if not found then raise exception 'Student is not in this live room'; end if;
  if participant_row.removed_at is null then
    update public.roster_live_participants
    set left_at = coalesce(left_at, now()), removed_at = now()
    where id = participant_row.id;
  end if;
  if participant_row.left_at is null then
    update public.roster_live_rooms
    set participant_count = (
      select count(*) from public.roster_live_participants
      where room_code = room_row.code and left_at is null
    ), updated_at = now()
    where code = room_row.code;
  end if;

  return jsonb_build_object('ok', true, 'participantId', participant_row.id);
end;
$$;

revoke all on function public.roster_teacher_remove_live_participant(text, uuid) from public;
grant execute on function public.roster_teacher_remove_live_participant(text, uuid) to authenticated;
grant execute on function public.roster_join_live_room(text, text, uuid) to anon, authenticated;
grant execute on function public.roster_get_my_live_participant(text, uuid) to anon, authenticated;
grant execute on function public.roster_submit_live_answer(text, uuid, integer, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
