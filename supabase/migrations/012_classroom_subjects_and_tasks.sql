-- GCR-style Subject Enrollments, Course Materials, Task Assignments & Student Submissions

create table if not exists public.subject_enrollments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.users_profile(id) on delete cascade,
  folder_id uuid not null references public.folders(id) on delete cascade,
  student_email text not null,
  created_at timestamptz not null default now(),
  unique (folder_id, student_email)
);

create table if not exists public.subject_materials (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.users_profile(id) on delete cascade,
  folder_id uuid not null references public.folders(id) on delete cascade,
  title text not null,
  description text not null default '',
  resource_url text not null default '',
  file_name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.classroom_tasks (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.users_profile(id) on delete cascade,
  folder_id uuid references public.folders(id) on delete set null,
  title text not null,
  instructions text not null default '',
  attachment_url text not null default '',
  due_at timestamptz,
  max_points integer not null default 100,
  target_type text not null default 'subject' check (target_type in ('subject', 'all_roster', 'groups', 'students')),
  target_emails jsonb not null default '[]'::jsonb,
  target_group_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.task_submissions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.classroom_tasks(id) on delete cascade,
  student_email text not null,
  student_name text not null default '',
  submission_text text not null default '',
  submission_url text not null default '',
  file_name text not null default '',
  status text not null default 'submitted' check (status in ('submitted', 'graded', 'returned')),
  grade integer,
  feedback text not null default '',
  submitted_at timestamptz not null default now(),
  graded_at timestamptz,
  unique (task_id, student_email)
);

alter table public.subject_enrollments enable row level security;
alter table public.subject_materials enable row level security;
alter table public.classroom_tasks enable row level security;
alter table public.task_submissions enable row level security;

drop policy if exists "Teachers manage subject enrollments" on public.subject_enrollments;
create policy "Teachers manage subject enrollments"
  on public.subject_enrollments
  for all
  using (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid()
        and (up.id = teacher_id or lower(up.email) = lower(student_email))
    )
  )
  with check (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid() and up.id = teacher_id
    )
  );

drop policy if exists "Teachers and enrolled students access subject materials" on public.subject_materials;
create policy "Teachers and enrolled students access subject materials"
  on public.subject_materials
  for all
  using (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid()
        and (
          up.id = teacher_id
          or exists (
            select 1 from public.subject_enrollments se
            where se.folder_id = subject_materials.folder_id
              and lower(se.student_email) = lower(up.email)
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid() and up.id = teacher_id
    )
  );

drop policy if exists "Teachers and students access classroom tasks" on public.classroom_tasks;
create policy "Teachers and students access classroom tasks"
  on public.classroom_tasks
  for all
  using (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid()
        and (
          up.id = teacher_id
          or exists (
            select 1 from public.roster_entries re
            where re.teacher_id = classroom_tasks.teacher_id
              and lower(re.student_email) = lower(up.email)
          )
          or exists (
            select 1 from public.subject_enrollments se
            where se.folder_id = classroom_tasks.folder_id
              and lower(se.student_email) = lower(up.email)
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid() and up.id = teacher_id
    )
  );

drop policy if exists "Students submit and teachers grade task submissions" on public.task_submissions;
create policy "Students submit and teachers grade task submissions"
  on public.task_submissions
  for all
  using (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid()
        and (
          lower(up.email) = lower(task_submissions.student_email)
          or exists (
            select 1 from public.classroom_tasks ct
            where ct.id = task_submissions.task_id and ct.teacher_id = up.id
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid()
        and (
          lower(up.email) = lower(task_submissions.student_email)
          or exists (
            select 1 from public.classroom_tasks ct
            where ct.id = task_submissions.task_id and ct.teacher_id = up.id
          )
        )
    )
  );
