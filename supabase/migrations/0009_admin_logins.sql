-- Crews and logins are run by the office:
--   Only admins create crews, add people, remove people and remove crews.
--   Invite codes no longer work, and signing up on your own gets you nothing until an admin adds you.
-- Setting passwords for other people needs a secret key, so that part is in supabase/functions/crew-logins.
-- It asks the functions below what the signed-in person is allowed to do.
-- Safe to run more than once.
-- Run in Supabase: SQL Editor -> New query -> paste -> Run (after 0008).

-- An admin of any crew can start a new one. So can the first person in an empty app.
create or replace function public.can_add_crew() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    exists (select 1 from crew_members where user_id = auth.uid() and role in ('owner','admin'))
    or not exists (select 1 from crews));
$$;

drop policy if exists "anyone signed in creates crew" on public.crews;
drop policy if exists "admins create crews" on public.crews;
create policy "admins create crews" on public.crews for insert to authenticated
  with check (created_by = auth.uid() and can_add_crew());

-- No more joining with a code, and no more leaving without an admin.
drop function if exists public.join_crew(text, text);
drop policy if exists "leave crew" on public.crew_members;

-- What each person on the crew types to sign in, for admins to hand out.
create or replace function public.crew_logins(c uuid) returns table (user_id uuid, login text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_crew_admin(c) then raise exception 'Only an admin can see logins'; end if;
  return query select m.user_id, u.email::text from crew_members m join auth.users u on u.id = m.user_id where m.crew_id = c;
end $$;

-- Is this login taken, and is the person on any crew right now? Null when the login is free.
create or replace function public.find_login(c uuid, login text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_crew_admin(c) then raise exception 'Only an admin can add people'; end if;
  return (select jsonb_build_object('id', u.id, 'on_a_crew', exists (select 1 from crew_members m where m.user_id = u.id))
            from auth.users u where lower(u.email) = lower(trim(login)) limit 1);
end $$;

create or replace function public.add_member(c uuid, member uuid, member_name text, new_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_crew_admin(c) then raise exception 'Only an admin can add people'; end if;
  if new_role is null or new_role not in ('admin','crew') then raise exception 'Role must be admin or crew'; end if;
  insert into crew_members (crew_id, user_id, display_name, role) values (c, member, member_name, new_role)
    on conflict do nothing;
  if not found then raise exception 'That person is already on this crew'; end if;
end $$;

-- Takes someone off the crew. Everything they entered stays.
create or replace function public.remove_member(c uuid, member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_crew_admin(c) then raise exception 'Only an admin can remove people'; end if;
  if member = auth.uid() then raise exception 'You can''t remove yourself. Ask another admin'; end if;
  if exists (select 1 from crew_members where crew_id = c and user_id = member and role = 'owner') then
    raise exception 'The person who created the crew can''t be removed';
  end if;
  delete from crew_members where crew_id = c and user_id = member;
end $$;

-- A new password lets the admin into everything that person can open, so the admin must already run all of
-- that person's crews. Nobody can reset the person who created a crew; they change their own.
create or replace function public.can_set_password(c uuid, member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_crew_admin(c) and member <> auth.uid()
    and exists (select 1 from crew_members where crew_id = c and user_id = member)
    and not exists (select 1 from crew_members where user_id = member and (role = 'owner' or not is_crew_admin(crew_id)));
$$;

-- Deletes a crew with its jobs, prints, redlines, footage and billing. The logins stay.
create or replace function public.remove_crew(c uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_crew_admin(c) then raise exception 'Only an admin can remove a crew'; end if;
  if not exists (select 1 from crew_members where user_id = auth.uid() and crew_id <> c and role in ('owner','admin')) then
    raise exception 'This is the only crew you run. Add another crew first, then remove this one';
  end if;
  -- Entries go first: deleting a pin or run they point at would write to their billing history as it is being deleted.
  delete from entries where print_id in (select p.id from prints p join jobs j on j.id = p.job_id where j.crew_id = c);
  delete from crews where id = c;
end $$;

revoke execute on function public.can_add_crew(), public.crew_logins(uuid), public.find_login(uuid, text),
  public.add_member(uuid, uuid, text, text), public.remove_member(uuid, uuid), public.can_set_password(uuid, uuid),
  public.remove_crew(uuid) from public, anon;
grant execute on function public.can_add_crew(), public.crew_logins(uuid), public.find_login(uuid, text),
  public.add_member(uuid, uuid, text, text), public.remove_member(uuid, uuid), public.can_set_password(uuid, uuid),
  public.remove_crew(uuid) to authenticated;
