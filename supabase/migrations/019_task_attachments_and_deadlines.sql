alter table public.classroom_tasks
  add column if not exists attachment_file_name text not null default '',
  add column if not exists attachment_is_compressed boolean not null default false,
  add column if not exists attachment_content_type text not null default '';

drop policy if exists "Teachers upload subject files" on storage.objects;
create policy "Teachers upload subject files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'subject-materials'
    and exists (
      select 1 from public.folders f
      where f.id::text = (storage.foldername(name))[1]
        and f.owner_id = public.current_profile_id()
        and (f.is_subject or f.parent_id is null)
    )
  );

create table if not exists public.classroom_task_deadline_overrides (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.classroom_tasks(id) on delete cascade,
  student_email text not null,
  extended_due_at timestamptz not null,
  updated_at timestamptz not null default now(),
  unique (task_id, student_email)
);

alter table public.classroom_task_deadline_overrides enable row level security;

drop policy if exists "Teachers and assigned students read task deadline overrides" on public.classroom_task_deadline_overrides;
create policy "Teachers and assigned students read task deadline overrides"
  on public.classroom_task_deadline_overrides for select to authenticated
  using (
    lower(student_email) = public.current_profile_email()
    or exists (
      select 1 from public.classroom_tasks t
      where t.id = classroom_task_deadline_overrides.task_id
        and t.teacher_id = public.current_profile_id()
    )
  );

drop policy if exists "Teachers manage task deadline overrides" on public.classroom_task_deadline_overrides;
create policy "Teachers manage task deadline overrides"
  on public.classroom_task_deadline_overrides for all to authenticated
  using (exists (
    select 1 from public.classroom_tasks t
    where t.id = classroom_task_deadline_overrides.task_id
      and t.teacher_id = public.current_profile_id()
  ))
  with check (exists (
    select 1 from public.classroom_tasks t
    where t.id = classroom_task_deadline_overrides.task_id
      and t.teacher_id = public.current_profile_id()
  ));

create or replace function public.roster_teacher_extend_classroom_task_deadline(
  p_task_id uuid,
  p_student_email text,
  p_extended_due_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  task_row public.classroom_tasks;
  student_email_value text := lower(trim(p_student_email));
  override_row public.classroom_task_deadline_overrides;
begin
  select * into task_row from public.classroom_tasks where id = p_task_id for update;
  if not found then raise exception 'Assignment not found'; end if;
  if task_row.teacher_id is distinct from public.current_profile_id() then
    raise exception 'Only the assignment teacher can change its deadline';
  end if;
  if student_email_value = '' then raise exception 'A student email is required'; end if;

  if task_row.target_type = 'subject' and not exists (
    select 1 from public.subject_enrollments se
    where se.folder_id = task_row.folder_id and lower(se.student_email) = student_email_value
  ) then raise exception 'This student is not enrolled in the assignment subject';
  elsif task_row.target_type = 'all_roster' and not exists (
    select 1 from public.roster_entries r
    where r.teacher_id = task_row.teacher_id and lower(r.student_email) = student_email_value
  ) then raise exception 'This student is not on the assignment roster';
  elsif task_row.target_type = 'students' and not (task_row.target_emails @> to_jsonb(array[student_email_value])) then
    raise exception 'This student is not assigned this task';
  elsif task_row.target_type = 'groups' and not exists (
    select 1 from public.roster_entries r
    where r.teacher_id = task_row.teacher_id and lower(r.student_email) = student_email_value
      and task_row.target_group_ids @> to_jsonb(array[r.group_id::text])
  ) then raise exception 'This student is not in an assigned group'; end if;

  if p_extended_due_at is null then
    delete from public.classroom_task_deadline_overrides
    where task_id = p_task_id and lower(student_email) = student_email_value;
    return jsonb_build_object('ok', true, 'extendedDueAt', null);
  end if;
  if p_extended_due_at <= now() then raise exception 'Choose a future deadline'; end if;

  insert into public.classroom_task_deadline_overrides(task_id, student_email, extended_due_at, updated_at)
  values (p_task_id, student_email_value, p_extended_due_at, now())
  on conflict (task_id, student_email) do update
    set extended_due_at = excluded.extended_due_at, updated_at = now()
  returning * into override_row;
  return jsonb_build_object('ok', true, 'extendedDueAt', override_row.extended_due_at);
end;
$$;

revoke all on function public.roster_teacher_extend_classroom_task_deadline(uuid, text, timestamptz) from public;
grant execute on function public.roster_teacher_extend_classroom_task_deadline(uuid, text, timestamptz) to authenticated;

create or replace function public.enforce_classroom_task_submission_deadline()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  task_row public.classroom_tasks;
  effective_due_at timestamptz;
begin
  select * into task_row from public.classroom_tasks where id = new.task_id;
  if not found then raise exception 'Assignment not found'; end if;
  if task_row.teacher_id = public.current_profile_id() then return new; end if;

  select coalesce(o.extended_due_at, task_row.due_at) into effective_due_at
  from (select 1) seed
  left join public.classroom_task_deadline_overrides o
    on o.task_id = new.task_id and lower(o.student_email) = lower(new.student_email);
  if effective_due_at is not null and now() > effective_due_at then
    raise exception 'The submission deadline has passed';
  end if;
  return new;
end;
$$;

drop trigger if exists classroom_task_submission_deadline on public.task_submissions;
create trigger classroom_task_submission_deadline
  before insert or update on public.task_submissions
  for each row execute function public.enforce_classroom_task_submission_deadline();

drop policy if exists "Task participants upload submission files" on storage.objects;
create policy "Task participants upload submission files" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'task-submissions'
    and (storage.foldername(name))[2] = public.current_profile_id()::text
    and exists (
      select 1 from public.classroom_tasks t
      where t.id::text = (storage.foldername(name))[1]
        and t.submission_type in ('file', 'any')
        and (
          (t.target_type = 'subject' and exists (
            select 1 from public.subject_enrollments se
            where se.folder_id = t.folder_id and lower(se.student_email) = public.current_profile_email()
          ))
          or (t.target_type = 'all_roster' and exists (
            select 1 from public.roster_entries r
            where r.teacher_id = t.teacher_id and lower(r.student_email) = public.current_profile_email()
          ))
          or (t.target_type = 'students' and t.target_emails @> to_jsonb(array[public.current_profile_email()]))
          or (t.target_type = 'groups' and exists (
            select 1 from public.roster_entries r
            where r.teacher_id = t.teacher_id and lower(r.student_email) = public.current_profile_email()
              and t.target_group_ids @> to_jsonb(array[r.group_id::text])
          ))
        )
        and now() <= coalesce((
          select o.extended_due_at from public.classroom_task_deadline_overrides o
          where o.task_id = t.id and lower(o.student_email) = public.current_profile_email()
        ), t.due_at, 'infinity'::timestamptz)
    )
  );

notify pgrst, 'reload schema';
