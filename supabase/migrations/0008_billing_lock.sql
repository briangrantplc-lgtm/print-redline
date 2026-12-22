-- Locks each billing week when it ends (Saturday night, Eastern time).
-- Keeps every version of the marks, terminals and cable runs that billing is worked out from, stamped with the
-- database's own clock. The report replays them, so a finished week always comes out the same, and anything
-- entered, changed or deleted later bills in the week it happened.
-- Only admins can read this history, and nobody can edit it.
-- Safe to run more than once.
-- Run in Supabase: SQL Editor -> New query -> paste -> Run (after 0007).

create table if not exists public.billing_history (
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  print_id uuid not null references public.prints(id) on delete cascade,
  kind text not null check (kind in ('entries','locations','runs')),
  row_id uuid not null,
  data jsonb not null
);
create index if not exists billing_history_print on public.billing_history (print_id, id);
create index if not exists billing_history_row on public.billing_history (row_id);

alter table public.billing_history enable row level security;
revoke all on public.billing_history from anon, authenticated;
grant select on public.billing_history to authenticated;
drop policy if exists "admins read billing history" on public.billing_history;
create policy "admins read billing history" on public.billing_history for select to authenticated
  using (is_crew_admin(print_crew(print_id)));

-- The parts of a row that can change a bill. Moving a pin or its callout box is not one of them.
create or replace function public.billing_part(kind text, r jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case kind
    when 'locations' then jsonb_build_array(r->'kind', r->'deleted', r->'callout'->'term_type', r->'callout' ? 'ends_at', r->'callout'->'ends_at')
    when 'runs' then r - array['updated_at','label','spans','planned_ft','author']
    else r - array['updated_at','notes','author','author_name']
  end;
$$;

create or replace function public.keep_billing_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and billing_part(tg_table_name, to_jsonb(old)) = billing_part(tg_table_name, to_jsonb(new)) then return null; end if;
  insert into billing_history (print_id, kind, row_id, data) values (new.print_id, tg_table_name, new.id, to_jsonb(new));
  return null;
end $$;
revoke execute on function public.keep_billing_history() from public;

drop trigger if exists keep_billing_history on public.entries;
create trigger keep_billing_history after insert or update on public.entries for each row execute function public.keep_billing_history();
drop trigger if exists keep_billing_history on public.locations;
create trigger keep_billing_history after insert or update on public.locations for each row execute function public.keep_billing_history();
drop trigger if exists keep_billing_history on public.runs;
create trigger keep_billing_history after insert or update on public.runs for each row execute function public.keep_billing_history();

-- What is in the app today is the starting point: marks count from when they were typed in, and pins and runs as they are now.
insert into public.billing_history (at, print_id, kind, row_id, data)
  select 'epoch', print_id, 'locations', id, to_jsonb(l) from public.locations l
   where not deleted and not exists (select 1 from public.billing_history h where h.row_id = l.id);
insert into public.billing_history (at, print_id, kind, row_id, data)
  select 'epoch', print_id, 'runs', id, to_jsonb(r) from public.runs r
   where not deleted and not exists (select 1 from public.billing_history h where h.row_id = r.id);
insert into public.billing_history (at, print_id, kind, row_id, data)
  select least(created_at, now()), print_id, 'entries', id, to_jsonb(e) from public.entries e
   where not deleted and not exists (select 1 from public.billing_history h where h.row_id = e.id);
