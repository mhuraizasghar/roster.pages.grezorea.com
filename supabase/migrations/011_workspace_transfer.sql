-- Workspace Collaborators & Cross-OTP Ownership Transfer

create table if not exists public.workspace_collaborators (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users_profile(id) on delete cascade,
  collaborator_email text not null,
  collaborator_id uuid references public.users_profile(id) on delete set null,
  role text not null default 'editor' check (role in ('editor', 'viewer')),
  status text not null default 'active' check (status in ('pending', 'active')),
  created_at timestamptz not null default now(),
  unique (owner_id, collaborator_email)
);

create table if not exists public.workspace_transfers (
  id uuid primary key default gen_random_uuid(),
  from_teacher_id uuid not null references public.users_profile(id) on delete cascade,
  from_email text not null,
  from_name text not null default '',
  to_teacher_id uuid references public.users_profile(id) on delete set null,
  to_email text not null,
  sender_otp text not null,
  recipient_otp text not null,
  sender_verified boolean not null default false,
  recipient_verified boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'completed', 'declined', 'cancelled')),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table public.workspace_collaborators enable row level security;
alter table public.workspace_transfers enable row level security;

drop policy if exists "Owners manage workspace collaborators" on public.workspace_collaborators;
create policy "Owners manage workspace collaborators"
  on public.workspace_collaborators
  for all
  using (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid()
        and (up.id = owner_id or lower(up.email) = lower(collaborator_email))
    )
  )
  with check (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid()
        and up.id = owner_id
    )
  );

drop policy if exists "Teachers view and update their workspace transfers" on public.workspace_transfers;
create policy "Teachers view and update their workspace transfers"
  on public.workspace_transfers
  for all
  using (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid()
        and (up.id = from_teacher_id or lower(up.email) = lower(to_email))
    )
  )
  with check (
    exists (
      select 1 from public.users_profile up
      where up.auth_uid = auth.uid()
        and (up.id = from_teacher_id or lower(up.email) = lower(to_email))
    )
  );

create or replace function public.complete_workspace_transfer(p_transfer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_transfer public.workspace_transfers%rowtype;
  v_caller_id uuid;
  v_target_id uuid;
begin
  select id into v_caller_id
  from public.users_profile
  where auth_uid = auth.uid()
  limit 1;

  if v_caller_id is null then
    raise exception 'Authenticated profile not found.';
  end if;

  select * into v_transfer
  from public.workspace_transfers
  where id = p_transfer_id
  for update;

  if not found then
    raise exception 'Transfer request not found.';
  end if;

  if v_transfer.status <> 'pending' then
    raise exception 'Transfer request is already %.', v_transfer.status;
  end if;

  if v_transfer.expires_at < now() then
    update public.workspace_transfers set status = 'cancelled' where id = p_transfer_id;
    raise exception 'Transfer request has expired.';
  end if;

  if not (v_transfer.sender_verified and v_transfer.recipient_verified) then
    raise exception 'Both sender and recipient OTPs must be verified before transfer can complete.';
  end if;

  select id into v_target_id
  from public.users_profile
  where lower(email) = lower(v_transfer.to_email)
    and role = 'teacher'
  limit 1;

  if v_target_id is null then
    raise exception 'Target teacher account (%) must exist in Roster.', v_transfer.to_email;
  end if;

  if v_caller_id <> v_transfer.from_teacher_id and v_caller_id <> v_target_id then
    raise exception 'Not authorized to complete this transfer.';
  end if;

  -- Transfer all workspace ownership atomically
  update public.folders set owner_id = v_target_id where owner_id = v_transfer.from_teacher_id;
  update public.quizzes set owner_id = v_target_id where owner_id = v_transfer.from_teacher_id;
  update public.groups set teacher_id = v_target_id where teacher_id = v_transfer.from_teacher_id;
  update public.roster_entries set teacher_id = v_target_id where teacher_id = v_transfer.from_teacher_id;
  update public.assignments set teacher_id = v_target_id where teacher_id = v_transfer.from_teacher_id;
  update public.live_rooms set teacher_id = v_target_id where teacher_id = v_transfer.from_teacher_id;

  update public.workspace_transfers
  set to_teacher_id = v_target_id,
      status = 'completed',
      completed_at = now()
  where id = p_transfer_id;

  return jsonb_build_object(
    'ok', true,
    'transferId', p_transfer_id,
    'toTeacherId', v_target_id
  );
end;
$$;

grant execute on function public.complete_workspace_transfer(uuid) to authenticated;
