alter table public.classroom_tasks
  add column if not exists library_folder_id uuid references public.folders(id) on delete set null;

update public.classroom_tasks
set library_folder_id = folder_id
where library_folder_id is null and folder_id is not null;

update public.classroom_tasks
set attachment_url = 'subject-materials:' || attachment_url
where attachment_url <> ''
  and attachment_url not like 'http%'
  and attachment_url not like 'data:%'
  and attachment_url not like 'subject-materials:%'
  and attachment_url not like 'task-attachments:%';

drop policy if exists "Teachers and students access classroom tasks" on public.classroom_tasks;
create policy "Teachers and assigned students access classroom tasks"
  on public.classroom_tasks for all to authenticated
  using (
    teacher_id = public.current_profile_id()
    or (target_type = 'subject' and exists (
      select 1 from public.subject_enrollments se
      where se.folder_id = classroom_tasks.folder_id
        and lower(se.student_email) = public.current_profile_email()
    ))
    or (target_type = 'all_roster' and exists (
      select 1 from public.roster_entries r
      where r.teacher_id = classroom_tasks.teacher_id
        and lower(r.student_email) = public.current_profile_email()
    ))
    or (target_type = 'students' and target_emails @> to_jsonb(array[public.current_profile_email()]))
    or (target_type = 'groups' and exists (
      select 1 from public.roster_entries r
      where r.teacher_id = classroom_tasks.teacher_id
        and lower(r.student_email) = public.current_profile_email()
        and target_group_ids @> to_jsonb(array[r.group_id::text])
    ))
  )
  with check (teacher_id = public.current_profile_id());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('task-attachments', 'task-attachments', false, 52428800, null)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "Teachers upload classroom task attachments" on storage.objects;
create policy "Teachers upload classroom task attachments" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'task-attachments'
    and exists (
      select 1 from public.classroom_tasks t
      where t.id::text = (storage.foldername(name))[1]
        and t.teacher_id = public.current_profile_id()
    )
  );

drop policy if exists "Assigned students read classroom task attachments" on storage.objects;
create policy "Assigned students read classroom task attachments" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'task-attachments'
    and exists (
      select 1 from public.classroom_tasks t
      where t.id::text = (storage.foldername(name))[1]
        and (
          t.teacher_id = public.current_profile_id()
          or (t.target_type = 'subject' and exists (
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

drop policy if exists "Teachers delete classroom task attachments" on storage.objects;
create policy "Teachers delete classroom task attachments" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'task-attachments'
    and exists (
      select 1 from public.classroom_tasks t
      where t.id::text = (storage.foldername(name))[1]
        and t.teacher_id = public.current_profile_id()
    )
  );

notify pgrst, 'reload schema';
