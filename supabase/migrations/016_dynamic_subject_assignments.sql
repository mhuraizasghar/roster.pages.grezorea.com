-- Subject quiz assignments retain their subject so later enrollments receive access.
alter table public.assignments
  add column if not exists subject_folder_id uuid references public.folders(id) on delete set null;

create index if not exists idx_assignments_subject_folder
  on public.assignments (subject_folder_id)
  where subject_folder_id is not null;

create or replace function public.add_student_to_subject_quiz_assignments()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.assignments a
  set target_emails = coalesce(a.target_emails, '[]'::jsonb) || jsonb_build_array(lower(trim(new.student_email)))
  where a.subject_folder_id = new.folder_id
    and a.teacher_id = new.teacher_id
    and a.target_type = 'students'
    and not (coalesce(a.target_emails, '[]'::jsonb) @> to_jsonb(array[lower(trim(new.student_email))]));

  return new;
end;
$$;

drop trigger if exists subject_enrollment_assign_quizzes on public.subject_enrollments;
create trigger subject_enrollment_assign_quizzes
  after insert on public.subject_enrollments
  for each row execute function public.add_student_to_subject_quiz_assignments();

create or replace function public.sync_group_roster_student_to_subjects()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.group_id is null or nullif(trim(new.student_email), '') is null then
    return new;
  end if;

  with recursive ancestry(id, parent_id) as (
    select g.id, g.parent_id
    from public.groups g
    where g.id = new.group_id and g.teacher_id = new.teacher_id
    union all
    select parent.id, parent.parent_id
    from public.groups parent
    join ancestry child on child.parent_id = parent.id
    where parent.teacher_id = new.teacher_id
  )
  insert into public.subject_enrollments (teacher_id, folder_id, student_email)
  select link.teacher_id, link.folder_id, lower(trim(new.student_email))
  from public.subject_group_links link
  join ancestry on ancestry.id = link.group_id
  where link.teacher_id = new.teacher_id
  on conflict (folder_id, student_email) do nothing;

  return new;
end;
$$;

drop trigger if exists roster_entry_sync_subjects on public.roster_entries;
create trigger roster_entry_sync_subjects
  after insert or update of group_id, student_email on public.roster_entries
  for each row execute function public.sync_group_roster_student_to_subjects();

drop policy if exists "assignments_student_subject_enrollment_read" on public.assignments;
create policy "assignments_student_subject_enrollment_read" on public.assignments
  for select using (
    subject_folder_id is not null
    and target_emails @> to_jsonb(array[public.current_profile_email()])
    and exists (
      select 1 from public.subject_enrollments se
      where se.folder_id = assignments.subject_folder_id
        and lower(se.student_email) = public.current_profile_email()
    )
  );

drop policy if exists "quiz_versions_subject_enrollment_read" on public.quiz_versions;
create policy "quiz_versions_subject_enrollment_read" on public.quiz_versions
  for select using (
    exists (
      select 1 from public.assignments a
      join public.subject_enrollments se on se.folder_id = a.subject_folder_id
      where a.quiz_version_id = quiz_versions.id
        and a.subject_folder_id is not null
        and a.target_emails @> to_jsonb(array[public.current_profile_email()])
        and lower(se.student_email) = public.current_profile_email()
    )
  );

create or replace function public.get_student_questions(p_quiz_version_id uuid, p_reveal boolean default false)
returns table (
  id uuid,
  "position" integer,
  type text,
  prompt text,
  options jsonb,
  points integer,
  time_limit_sec integer,
  image_url text,
  correct_answer jsonb,
  explanation text
)
language sql stable security definer set search_path = public as $$
  select q.id, q.position, q.type, q.prompt, q.options, q.points, q.time_limit_sec, q.image_url,
    case when p_reveal and exists (
      select 1 from public.attempts att
      join public.assignments a on a.id = att.assignment_id
      where att.student_id = public.current_profile_id()
        and att.quiz_version_id = p_quiz_version_id
        and att.status in ('submitted', 'late')
        and coalesce((a.settings->>'showAnswersAfterSubmit')::boolean, false)
    ) then q.correct_answer else null end,
    case when p_reveal and exists (
      select 1 from public.attempts att
      join public.assignments a on a.id = att.assignment_id
      where att.student_id = public.current_profile_id()
        and att.quiz_version_id = p_quiz_version_id
        and att.status in ('submitted', 'late')
        and coalesce((a.settings->>'showAnswersAfterSubmit')::boolean, false)
    ) then q.explanation else '' end
  from public.questions q
  where q.quiz_version_id = p_quiz_version_id
    and exists (
      select 1 from public.assignments a
      where a.quiz_version_id = q.quiz_version_id
        and (
          exists (
            select 1 from public.subject_enrollments se
            where a.subject_folder_id is not null
              and se.folder_id = a.subject_folder_id
              and lower(se.student_email) = public.current_profile_email()
              and a.target_emails @> to_jsonb(array[public.current_profile_email()])
          )
          or exists (
            select 1 from public.roster_entries r
            where r.teacher_id = a.teacher_id
              and lower(r.student_email) = public.current_profile_email()
              and (a.target_type = 'all_roster'
                or (a.target_type = 'students' and a.target_emails @> to_jsonb(array[public.current_profile_email()]))
                or (a.target_type = 'groups' and r.group_id is not null and a.target_group_ids @> to_jsonb(array[r.group_id::text])))
          )
        )
    )
  order by q.position;
$$;

create or replace function public.roster_start_assignment_attempt(p_assignment_id uuid)
returns public.attempts language plpgsql security definer set search_path = public as $$
declare
  v_student_id uuid;
  v_student_email text;
  v_assignment public.assignments;
  v_existing public.attempts;
  v_created public.attempts;
  v_used_count integer;
  v_max_attempts integer;
  v_role text;
begin
  v_student_id := public.current_profile_id();
  v_student_email := public.current_profile_email();
  select up.role into v_role from public.users_profile up where up.auth_uid = auth.uid();
  if v_student_id is null or v_student_email is null or v_role <> 'student' then
    raise exception 'Verified student session required';
  end if;
  select a.* into v_assignment from public.assignments a where a.id = p_assignment_id;
  if not found then raise exception 'Assignment not found'; end if;

  if not (
    exists (
      select 1 from public.subject_enrollments se
      where v_assignment.subject_folder_id is not null
        and se.folder_id = v_assignment.subject_folder_id
        and lower(se.student_email) = v_student_email
        and v_assignment.target_emails @> to_jsonb(array[v_student_email])
    )
    or exists (
      select 1 from public.roster_entries r
      where r.teacher_id = v_assignment.teacher_id and lower(r.student_email) = v_student_email
        and (v_assignment.target_type = 'all_roster'
          or (v_assignment.target_type = 'students' and v_assignment.target_emails @> to_jsonb(array[v_student_email]))
          or (v_assignment.target_type = 'groups' and r.group_id is not null and v_assignment.target_group_ids @> to_jsonb(array[r.group_id::text])))
    )
  ) then
    raise exception 'Assignment is not available to this student';
  end if;

  select a.* into v_existing from public.attempts a
  where a.assignment_id = p_assignment_id and a.student_id = v_student_id and a.status = 'in_progress' limit 1;
  if found then return v_existing; end if;
  if v_assignment.due_at is not null and now() > v_assignment.due_at then raise exception 'Assignment due date has passed'; end if;
  v_max_attempts := coalesce((v_assignment.settings->>'maxAttempts')::integer, 1);
  select count(*) into v_used_count from public.attempts a
    where a.assignment_id = p_assignment_id and a.student_id = v_student_id and a.status <> 'in_progress';
  if v_max_attempts <> 0 and v_used_count >= v_max_attempts then raise exception 'Maximum attempts reached'; end if;
  begin
    insert into public.attempts(student_id, student_email, teacher_id, quiz_version_id, assignment_id, status, question_order)
    values (v_student_id, v_student_email, v_assignment.teacher_id, v_assignment.quiz_version_id, v_assignment.id, 'in_progress', '[]'::jsonb)
    returning * into v_created;
  exception when unique_violation then
    select a.* into v_created from public.attempts a
      where a.assignment_id = p_assignment_id and a.student_id = v_student_id and a.status = 'in_progress' limit 1;
  end;
  return v_created;
end;
$$;

revoke all on function public.roster_start_assignment_attempt(uuid) from public;
grant execute on function public.roster_start_assignment_attempt(uuid) to authenticated;
revoke all on function public.get_student_questions(uuid, boolean) from public;
grant execute on function public.get_student_questions(uuid, boolean) to authenticated;
