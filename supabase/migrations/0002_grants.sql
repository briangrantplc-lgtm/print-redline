-- Newer Supabase projects don't grant table access to signed-in users by default.
-- Row-level security policies (0001) still decide which rows each crew can see.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.crews, public.crew_members, public.jobs, public.prints, public.redlines, public.changes
  to authenticated;
grant execute on function public.join_crew(text, text), public.is_crew_member(uuid),
  public.job_crew(uuid), public.print_crew(uuid) to authenticated;
