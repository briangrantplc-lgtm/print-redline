-- Print Redline: taught symbols, pole/terminal pins, cable runs, and daily footage entries.
-- Run in Supabase: SQL Editor -> New query -> paste -> Run (after 0001 and 0002).

-- A symbol the crew taught the app (e.g. "pole" circle, "terminal" box).
-- Shared by the whole crew so it works on every print they upload.
create table public.symbols (
  id uuid primary key,
  crew_id uuid not null references public.crews(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('pole','terminal','splice','other')),
  w int not null,            -- template size in pixels (at `scale` px per PDF point)
  h int not null,
  scale real not null default 2,
  mask text not null,        -- w*h chars of '0'/'1' (1 = ink)
  preview text,              -- small PNG data URL for the legend
  author uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);

-- A place on the print where workers enter numbers: a pole, terminal or splice.
create table public.locations (
  id uuid primary key,
  print_id uuid not null references public.prints(id) on delete cascade,
  page int not null,
  kind text not null check (kind in ('pole','terminal','splice','other')),
  label text,
  x real not null,           -- PDF viewport units at scale 1 (same as redlines)
  y real not null,
  source text not null default 'manual' check (source in ('manual','found')),
  symbol_id uuid,
  author uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
create index on public.locations (print_id, page);

-- A cable run drawn pole-to-pole, with its size and the planned span footages read off the print.
create table public.runs (
  id uuid primary key,
  print_id uuid not null references public.prints(id) on delete cascade,
  page int not null,
  cable_size text not null,
  label text,
  points jsonb not null,     -- [{x, y, loc?}] in PDF viewport units
  spans jsonb not null,      -- planned feet for each segment (null when not found on the print)
  planned_ft numeric,
  author uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
create index on public.runs (print_id, page);

-- What a worker entered at a pole or terminal on a given day.
create table public.entries (
  id uuid primary key,
  print_id uuid not null references public.prints(id) on delete cascade,
  location_id uuid references public.locations(id) on delete set null,
  run_id uuid references public.runs(id) on delete set null,
  page int not null,
  work_date date not null default current_date,
  crew_name text,
  cable_size text,
  footage numeric,           -- feet placed
  coil numeric,              -- coil / slack loop feet
  notes text,
  author uuid not null default auth.uid() references auth.users(id),
  author_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
create index on public.entries (print_id);
create index on public.entries (work_date);

alter table public.symbols enable row level security;
alter table public.locations enable row level security;
alter table public.runs enable row level security;
alter table public.entries enable row level security;

create policy "crew symbols" on public.symbols for all
  using (is_crew_member(crew_id)) with check (is_crew_member(crew_id));
create policy "crew locations" on public.locations for all
  using (is_crew_member(print_crew(print_id))) with check (is_crew_member(print_crew(print_id)));
create policy "crew runs" on public.runs for all
  using (is_crew_member(print_crew(print_id))) with check (is_crew_member(print_crew(print_id)));
create policy "crew entries" on public.entries for all
  using (is_crew_member(print_crew(print_id))) with check (is_crew_member(print_crew(print_id)));

grant select, insert, update, delete on public.symbols, public.locations, public.runs, public.entries to authenticated;

alter publication supabase_realtime add table public.symbols, public.locations, public.runs, public.entries;
