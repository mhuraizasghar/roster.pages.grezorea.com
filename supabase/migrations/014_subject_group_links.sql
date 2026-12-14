-- Persist subject-to-group links so auto-enrollment works across sessions/devices.
create table if not exists public.subject_group_links (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.users_profile(id) on delete cascade,
  folder_id uuid not null references public.folders(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (folder_id, group_id)
);

create index if not exists idx_subject_group_links_teacher_folder
  on public.subject_group_links (teacher_id, folder_id);

alter table public.subject_group_links enable row level security;

drop policy if exists "Teachers manage their subject group links" on public.subject_group_links;
create policy "Teachers manage their subject group links"
  on public.subject_group_links
  for all
  using (teacher_id = public.current_profile_id())
  with check (
    teacher_id = public.current_profile_id()
    and exists (
      select 1 from public.folders f
      where f.id = folder_id and f.owner_id = public.current_profile_id() and f.is_subject
    )
    and exists (
      select 1 from public.groups g
      where g.id = group_id and g.teacher_id = public.current_profile_id()
    )
  );
