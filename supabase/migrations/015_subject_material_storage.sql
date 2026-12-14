-- Store uploaded course files in private object storage instead of embedding
-- base64 data in PostgreSQL rows.
alter table public.subject_materials
  add column if not exists is_compressed boolean not null default false;
alter table public.subject_materials
  add column if not exists content_type text not null default '';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('subject-materials', 'subject-materials', false, 52428800, null)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "Teachers and enrolled students read subject files" on storage.objects;
create policy "Teachers and enrolled students read subject files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'subject-materials'
    and (
      exists (
        select 1 from public.folders f
        where f.id::text = (storage.foldername(name))[1]
          and f.owner_id = public.current_profile_id()
      )
      or exists (
        select 1
        from public.subject_enrollments se
        join public.users_profile up on lower(up.email) = lower(se.student_email)
        where se.folder_id::text = (storage.foldername(name))[1]
          and up.id = public.current_profile_id()
      )
    )
  );

drop policy if exists "Teachers upload subject files" on storage.objects;
create policy "Teachers upload subject files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'subject-materials'
    and exists (
      select 1 from public.folders f
      where f.id::text = (storage.foldername(name))[1]
        and f.owner_id = public.current_profile_id()
        and f.is_subject
    )
  );

drop policy if exists "Teachers update subject files" on storage.objects;
create policy "Teachers update subject files"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'subject-materials'
    and exists (
      select 1 from public.folders f
      where f.id::text = (storage.foldername(name))[1]
        and f.owner_id = public.current_profile_id()
    )
  )
  with check (
    bucket_id = 'subject-materials'
    and exists (
      select 1 from public.folders f
      where f.id::text = (storage.foldername(name))[1]
        and f.owner_id = public.current_profile_id()
    )
  );

drop policy if exists "Teachers delete subject files" on storage.objects;
create policy "Teachers delete subject files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'subject-materials'
    and exists (
      select 1 from public.folders f
      where f.id::text = (storage.foldername(name))[1]
        and f.owner_id = public.current_profile_id()
    )
  );
