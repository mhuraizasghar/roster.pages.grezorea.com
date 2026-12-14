alter table public.classroom_tasks
  add column if not exists submission_type text not null default 'any'
  check (submission_type in ('text', 'file', 'link', 'any'));
alter table public.classroom_tasks
  add column if not exists task_kind text not null default 'assignment'
  check (task_kind in ('assignment', 'lab_task'));

alter table public.task_submissions
  add column if not exists submission_storage_path text not null default '',
  add column if not exists submission_compressed boolean not null default false,
  add column if not exists submission_content_type text not null default '';

drop policy if exists "Students submit and teachers grade task submissions" on public.task_submissions;
create policy "Task participants submit and teachers grade"
  on public.task_submissions for all
  using (
    exists (
      select 1 from public.classroom_tasks t
      where t.id = task_submissions.task_id
        and (
          t.teacher_id = public.current_profile_id()
          or (lower(task_submissions.student_email) = public.current_profile_email() and (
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
          ))
        )
    )
  )
  with check (
    exists (
      select 1 from public.classroom_tasks t
      where t.id = task_submissions.task_id
        and (
          t.teacher_id = public.current_profile_id()
          or (lower(task_submissions.student_email) = public.current_profile_email() and (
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
          ))
        )
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('task-submissions', 'task-submissions', false, 52428800, null)
on conflict (id) do update set public = false, file_size_limit = 52428800;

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
    )
  );

drop policy if exists "Task participants and teachers read submission files" on storage.objects;
create policy "Task participants and teachers read submission files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'task-submissions'
    and (
      exists (
        select 1 from public.classroom_tasks t
        where t.id::text = (storage.foldername(name))[1]
          and t.teacher_id = public.current_profile_id()
      )
      or exists (
        select 1 from public.task_submissions s
        where s.submission_storage_path = name
          and lower(s.student_email) = public.current_profile_email()
      )
    )
  );

drop policy if exists "Task participants and teachers delete submission files" on storage.objects;
create policy "Task participants and teachers delete submission files" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'task-submissions'
    and (
      exists (
        select 1 from public.classroom_tasks t
        where t.id::text = (storage.foldername(name))[1]
          and t.teacher_id = public.current_profile_id()
      )
      or exists (
        select 1 from public.task_submissions s
        where s.submission_storage_path = name
          and lower(s.student_email) = public.current_profile_email()
      )
    )
  );
