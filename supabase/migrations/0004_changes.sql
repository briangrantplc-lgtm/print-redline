-- Print Redline: as-built change log (the rows of the redline spreadsheet).
-- Run in Supabase: SQL Editor -> New query -> paste -> Run (after 0003).

alter table public.changes add column if not exists updated_at timestamptz not null default now();
alter table public.changes add column if not exists deleted boolean not null default false;
alter table public.changes alter column id drop default;

alter table public.changes drop constraint if exists changes_change_type_check;
alter table public.changes add constraint changes_change_type_check
  check (change_type in ('footage','pole','splice','terminal','cable','note','other'));

create index if not exists changes_print_idx on public.changes (print_id);
grant select, insert, update, delete on public.changes to authenticated;
