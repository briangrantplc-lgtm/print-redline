-- Two roles, assignable in the app:
--   Admin: everything, including jobs, prints, reports, billing with its rates, and who is an admin.
--   Crew:  open the crew's prints, and enter and change redlines, pins, cable runs and footage.
-- Whoever created the crew is always an admin. People who join with the invite code start as crew.
-- The database enforces this, whatever the app shows.
-- Safe to run more than once, and on top of the earlier 0007_office_billing.sql.
-- Run in Supabase: SQL Editor -> New query -> paste -> Run.

-- Undo the earlier version of this file, if it was run.
drop policy if exists "office reads billing" on storage.objects;
drop policy if exists "office uploads billing" on storage.objects;
drop function if exists public.set_office(uuid, uuid, boolean);
drop function if exists public.is_crew_office(uuid);

alter table public.crew_members drop constraint if exists crew_members_role_check;
update public.crew_members set role = 'admin' where role = 'office';
update public.crew_members set role = 'crew' where role = 'member';
alter table public.crew_members alter column role set default 'crew';
alter table public.crew_members add constraint crew_members_role_check check (role in ('owner','admin','crew'));

create or replace function public.is_crew_admin(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from crew_members where crew_id = c and user_id = auth.uid() and role in ('owner','admin'));
$$;

-- Admins assign roles. The owner's own role can't be changed, so a crew always has an admin.
create or replace function public.set_role(c uuid, member uuid, new_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_crew_admin(c) then raise exception 'Only an admin can change roles'; end if;
  if new_role is null or new_role not in ('admin','crew') then raise exception 'Role must be admin or crew'; end if;
  update crew_members set role = new_role where crew_id = c and user_id = member and role <> 'owner';
end $$;

revoke execute on function public.set_role(uuid, uuid, text) from public;
grant execute on function public.is_crew_admin(uuid), public.set_role(uuid, uuid, text) to authenticated;

-- Jobs and prints: the whole crew opens them, only admins add, change or remove them.
drop policy if exists "crew jobs" on public.jobs;
drop policy if exists "crew reads jobs" on public.jobs;
drop policy if exists "admins manage jobs" on public.jobs;
create policy "crew reads jobs" on public.jobs for select using (is_crew_member(crew_id));
create policy "admins manage jobs" on public.jobs for all
  using (is_crew_admin(crew_id)) with check (is_crew_admin(crew_id));

drop policy if exists "crew prints" on public.prints;
drop policy if exists "crew reads print list" on public.prints;
drop policy if exists "admins manage prints" on public.prints;
create policy "crew reads print list" on public.prints for select using (is_crew_member(job_crew(job_id)));
create policy "admins manage prints" on public.prints for all
  using (is_crew_admin(job_crew(job_id))) with check (is_crew_admin(job_crew(job_id)));

drop policy if exists "crew uploads prints" on storage.objects;
drop policy if exists "admins upload prints" on storage.objects;
create policy "admins upload prints" on storage.objects for insert to authenticated
  with check (bucket_id = 'prints' and public.is_crew_admin(((storage.foldername(name))[1])::uuid));

-- Private storage for billing templates, which hold the rates. Path: <crew_id>/<file>
insert into storage.buckets (id, name, public) values ('billing', 'billing', false)
  on conflict (id) do nothing;
drop policy if exists "admins read billing" on storage.objects;
create policy "admins read billing" on storage.objects for select to authenticated
  using (bucket_id = 'billing' and public.is_crew_admin(((storage.foldername(name))[1])::uuid));
drop policy if exists "admins upload billing" on storage.objects;
create policy "admins upload billing" on storage.objects for insert to authenticated
  with check (bucket_id = 'billing' and public.is_crew_admin(((storage.foldername(name))[1])::uuid));
