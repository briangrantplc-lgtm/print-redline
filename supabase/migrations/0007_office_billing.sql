-- Billing rates are for office people only. The crew's owner (whoever created the crew) is always office,
-- and picks who else is. The billing template, which holds the rates, gets its own storage that only
-- office people can open: the database refuses everyone else, whatever the app shows.
-- Run in Supabase: SQL Editor -> New query -> paste -> Run.

alter table public.crew_members drop constraint if exists crew_members_role_check;
alter table public.crew_members add constraint crew_members_role_check check (role in ('owner','office','member'));

create or replace function public.is_crew_office(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from crew_members where crew_id = c and user_id = auth.uid() and role in ('owner','office'));
$$;

-- Only the crew's owner can give or take away office access.
create or replace function public.set_office(c uuid, member uuid, office boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from crew_members where crew_id = c and user_id = auth.uid() and role = 'owner') then
    raise exception 'Only the crew owner can change office access';
  end if;
  update crew_members set role = case when office then 'office' else 'member' end
    where crew_id = c and user_id = member and role <> 'owner';
end $$;

revoke execute on function public.set_office(uuid, uuid, boolean) from public;
grant execute on function public.is_crew_office(uuid), public.set_office(uuid, uuid, boolean) to authenticated;

-- Private storage for billing templates. Path: <crew_id>/<file>
insert into storage.buckets (id, name, public) values ('billing', 'billing', false)
  on conflict (id) do nothing;
drop policy if exists "office reads billing" on storage.objects;
create policy "office reads billing" on storage.objects for select to authenticated
  using (bucket_id = 'billing' and public.is_crew_office(((storage.foldername(name))[1])::uuid));
drop policy if exists "office uploads billing" on storage.objects;
create policy "office uploads billing" on storage.objects for insert to authenticated
  with check (bucket_id = 'billing' and public.is_crew_office(((storage.foldername(name))[1])::uuid));
