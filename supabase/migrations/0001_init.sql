-- Print Redline: crews, jobs, prints, redlines, change log.
-- Run in Supabase: SQL Editor -> New query -> paste -> Run.

create extension if not exists pgcrypto;

create table public.crews (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text not null unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.crew_members (
  crew_id uuid not null references public.crews(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (crew_id, user_id)
);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  crew_id uuid not null references public.crews(id) on delete cascade,
  name text not null,
  job_number text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.prints (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  file_name text not null,
  storage_path text not null,
  page_count int,
  uploaded_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

-- One row per markup on a page. Geometry is stored in PDF page units (points).
create table public.redlines (
  id uuid primary key,
  print_id uuid not null references public.prints(id) on delete cascade,
  page int not null,
  kind text not null check (kind in ('pen','line','arrow','cloud','strike','text')),
  color text not null default '#e00000',
  data jsonb not null,
  author uuid not null default auth.uid() references auth.users(id),
  author_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
create index on public.redlines (print_id, page);

-- Change log rows that become the as-built spreadsheet.
create table public.changes (
  id uuid primary key default gen_random_uuid(),
  print_id uuid not null references public.prints(id) on delete cascade,
  redline_id uuid references public.redlines(id) on delete set null,
  page int not null,
  change_type text not null check (change_type in ('footage','splice','terminal','cable','note','other')),
  item text,
  planned text,
  as_built text,
  comment text,
  author uuid not null default auth.uid() references auth.users(id),
  author_name text,
  created_at timestamptz not null default now()
);

-- Membership helper (security definer avoids RLS recursion).
create or replace function public.is_crew_member(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from crew_members where crew_id = c and user_id = auth.uid());
$$;

create or replace function public.job_crew(j uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select crew_id from jobs where id = j;
$$;

create or replace function public.print_crew(p uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select j.crew_id from prints pr join jobs j on j.id = pr.job_id where pr.id = p;
$$;

-- Creating a crew makes you its owner.
create or replace function public.add_crew_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into crew_members (crew_id, user_id, role, display_name)
  values (new.id, new.created_by, 'owner',
          (select coalesce(raw_user_meta_data->>'name', email) from auth.users where id = new.created_by));
  return new;
end $$;
create trigger crews_add_owner after insert on public.crews
  for each row execute function public.add_crew_owner();

-- Join a crew with its invite code.
create or replace function public.join_crew(code text, name text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  select id into c from crews where invite_code = upper(trim(code));
  if c is null then raise exception 'Invite code not found'; end if;
  insert into crew_members (crew_id, user_id, display_name)
  values (c, auth.uid(), coalesce(name, (select email from auth.users where id = auth.uid())))
  on conflict do nothing;
  return c;
end $$;

alter table public.crews enable row level security;
alter table public.crew_members enable row level security;
alter table public.jobs enable row level security;
alter table public.prints enable row level security;
alter table public.redlines enable row level security;
alter table public.changes enable row level security;

create policy "members read crew" on public.crews for select using (is_crew_member(id));
create policy "anyone signed in creates crew" on public.crews for insert to authenticated with check (created_by = auth.uid());
create policy "owner renames crew" on public.crews for update using (created_by = auth.uid());

create policy "members see members" on public.crew_members for select using (is_crew_member(crew_id));
create policy "leave crew" on public.crew_members for delete using (user_id = auth.uid());

create policy "crew jobs" on public.jobs for all
  using (is_crew_member(crew_id)) with check (is_crew_member(crew_id));
create policy "crew prints" on public.prints for all
  using (is_crew_member(job_crew(job_id))) with check (is_crew_member(job_crew(job_id)));
create policy "crew redlines read" on public.redlines for select using (is_crew_member(print_crew(print_id)));
create policy "crew redlines add" on public.redlines for insert with check (is_crew_member(print_crew(print_id)) and author = auth.uid());
create policy "crew redlines edit" on public.redlines for update using (is_crew_member(print_crew(print_id)));
create policy "crew changes" on public.changes for all
  using (is_crew_member(print_crew(print_id))) with check (is_crew_member(print_crew(print_id)));

-- Live updates so the crew sees each other's redlines.
alter publication supabase_realtime add table public.redlines, public.changes;

-- Private storage for print PDFs. Path: <crew_id>/<job_id>/<file>
insert into storage.buckets (id, name, public) values ('prints', 'prints', false)
  on conflict (id) do nothing;
create policy "crew reads prints" on storage.objects for select
  using (bucket_id = 'prints' and is_crew_member(((storage.foldername(name))[1])::uuid));
create policy "crew uploads prints" on storage.objects for insert
  with check (bucket_id = 'prints' and is_crew_member(((storage.foldername(name))[1])::uuid));
