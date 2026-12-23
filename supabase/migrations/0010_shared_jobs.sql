-- Several crews on one job. An admin puts a crew on a job that belongs to another crew, and takes it off again.
-- A crew on a shared job opens that job's prints and works on them like the crew that has the job. It sees none of
-- that crew's other jobs. Reports and billing stay with the admins of the crew that has the job.
-- Safe to run more than once.
-- Run in Supabase: SQL Editor -> New query -> paste -> Run (after 0009).

create table if not exists public.job_crews (
  job_id uuid not null references public.jobs(id) on delete cascade,
  crew_id uuid not null references public.crews(id) on delete cascade,
  added_by uuid default auth.uid() references auth.users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (job_id, crew_id)
);
create index if not exists job_crews_crew on public.job_crews (crew_id);

-- Can this person open the job: through the crew that has it, or a crew that was put on it?
create or replace function public.can_open_job(j uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_crew_member(job_crew(j))
    or exists (select 1 from job_crews s where s.job_id = j and is_crew_member(s.crew_id));
$$;

create or replace function public.can_open_print(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select can_open_job((select job_id from prints where id = p));
$$;

-- Taught symbols belong to the crew that has the job, and everyone working on its jobs uses them.
create or replace function public.can_use_symbols(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_crew_member(c)
    or exists (select 1 from job_crews s join jobs j on j.id = s.job_id where j.crew_id = c and is_crew_member(s.crew_id));
$$;

revoke execute on function public.can_open_job(uuid), public.can_open_print(uuid), public.can_use_symbols(uuid) from public, anon;
grant execute on function public.can_open_job(uuid), public.can_open_print(uuid), public.can_use_symbols(uuid) to authenticated;

-- Putting a crew on a job takes an admin of both crews.
alter table public.job_crews enable row level security;
revoke all on public.job_crews from anon, authenticated;
grant select, insert, delete on public.job_crews to authenticated;
drop policy if exists "see who is on a job" on public.job_crews;
create policy "see who is on a job" on public.job_crews for select to authenticated
  using (is_crew_member(crew_id) or is_crew_member(job_crew(job_id)));
drop policy if exists "admins put crews on jobs" on public.job_crews;
create policy "admins put crews on jobs" on public.job_crews for insert to authenticated
  with check (is_crew_admin(crew_id) and is_crew_admin(job_crew(job_id)) and crew_id <> job_crew(job_id));
drop policy if exists "admins take crews off jobs" on public.job_crews;
create policy "admins take crews off jobs" on public.job_crews for delete to authenticated
  using (is_crew_admin(job_crew(job_id)));

-- Everything on a job's prints is open to every crew on the job.
drop policy if exists "crew reads jobs" on public.jobs;
create policy "crew reads jobs" on public.jobs for select using (is_crew_member(crew_id) or can_open_job(id));
drop policy if exists "crew reads print list" on public.prints;
create policy "crew reads print list" on public.prints for select using (can_open_job(job_id));

drop policy if exists "crew redlines read" on public.redlines;
create policy "crew redlines read" on public.redlines for select using (can_open_print(print_id));
drop policy if exists "crew redlines add" on public.redlines;
create policy "crew redlines add" on public.redlines for insert with check (can_open_print(print_id) and author = auth.uid());
drop policy if exists "crew redlines edit" on public.redlines;
create policy "crew redlines edit" on public.redlines for update using (can_open_print(print_id));

drop policy if exists "crew changes" on public.changes;
create policy "crew changes" on public.changes for all using (can_open_print(print_id)) with check (can_open_print(print_id));
drop policy if exists "crew locations" on public.locations;
create policy "crew locations" on public.locations for all using (can_open_print(print_id)) with check (can_open_print(print_id));
drop policy if exists "crew runs" on public.runs;
create policy "crew runs" on public.runs for all using (can_open_print(print_id)) with check (can_open_print(print_id));
drop policy if exists "crew entries" on public.entries;
create policy "crew entries" on public.entries for all using (can_open_print(print_id)) with check (can_open_print(print_id));
drop policy if exists "crew symbols" on public.symbols;
create policy "crew symbols" on public.symbols for all using (can_use_symbols(crew_id)) with check (can_use_symbols(crew_id));

-- The PDF files. Path: <crew that has the job>/<job>/<file>
drop policy if exists "crew reads prints" on storage.objects;
create policy "crew reads prints" on storage.objects for select to authenticated
  using (bucket_id = 'prints' and (
    public.is_crew_member(((storage.foldername(name))[1])::uuid)
    or public.can_open_job(((storage.foldername(name))[2])::uuid)));
